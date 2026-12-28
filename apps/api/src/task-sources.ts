import { Router } from 'express';
import { z } from 'zod';
import { and, eq, inArray, isNull, lt, lte, ne, or, sql as dsql } from 'drizzle-orm';
import {
  redact,
  taskPriorities,
  taskSchema,
  taskSourceFailureSchema,
  taskSourceSyncCommandSchema,
  taskSourceSyncResultSchema,
  type ExternalTask,
  type TaskStatus,
  patchSchema,
} from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { assertGoal } from './goals.js';
import { runnerOnline } from './service.js';
import { listDependencies, putDependencies, syncDependencies } from './task-dependencies.js';
import {
  createTaskSource,
  importTaskSourceItems,
  listTaskSources,
  syncTaskSourceNow,
  updateTaskSource,
} from './task-source-config.js';
import { applyComments, listTaskComments, MAX_ATTEMPTS, postComment } from './task-comments.js';
import { failedPushes, retryPushes } from './task-pushes.js';

// A sync holds its source for 10 minutes after its last page (#53): each page renews it.
const LEASE = dsql`now() + interval '10 minutes'`;
// "Sync now" during a sync leaves it due, so another follows; otherwise the interval applies.
// While webhooks arrive (a verified delivery within 24 h, #68) polling is only a 30-min backstop.
const NEXT_SYNC = dsql`CASE
  WHEN sync_started_at IS NOT NULL AND next_sync_at <= now() THEN next_sync_at
  WHEN webhook_ok_at > now() - interval '24 hours'
    THEN now() + make_interval(mins => greatest(sync_interval_minutes, 30))
  ELSE now() + make_interval(mins => sync_interval_minutes) END`;

/** Queues an outbound row, only for tasks of a tracker source; local tasks never get one. */
async function insertOutbox(
  tx: Tx,
  taskId: string,
  op: 'status' | 'comment' | 'link' | 'fields',
  payload: Record<string, unknown>,
  key: string | null,
) {
  await tx.execute(dsql`INSERT INTO task_outbox(task_id, op, payload, key)
    SELECT t.id, ${op}, ${JSON.stringify(payload)}::jsonb, ${key}
    FROM tasks t JOIN task_sources ts ON ts.id = t.source_id
    WHERE t.id = ${taskId} AND ts.kind <> 'local'
    ON CONFLICT (key) DO NOTHING`);
}

/**
 * Replaces the task's pending status push with the newest status. Delete-then-insert gives the row
 * a new id, so a late "delivered" for the old row cannot mark the newer status done. Callers hold
 * the task row lock (they just updated it), which serialises concurrent changes. `reopen` (#218): a
 * person moved a done task back; it stays with the row until a push delivers it.
 */
export async function enqueueStatus(tx: Tx, taskId: string, status: TaskStatus, reopen = false) {
  const replaced = await tx
    .delete(s.taskOutbox)
    .where(
      and(
        eq(s.taskOutbox.taskId, taskId),
        eq(s.taskOutbox.op, 'status'),
        isNull(s.taskOutbox.doneAt),
      ),
    )
    .returning({ payload: s.taskOutbox.payload });
  const keep = reopen || replaced.some((x) => (x.payload as { reopen?: boolean }).reopen);
  await insertOutbox(tx, taskId, 'status', { status, ...(keep && { reopen: true }) }, null);
}

type Synced = { title: string; description: string; labels: string[] };
type Edited = { id: string; title: string; description: string; labels: string[] };

/**
 * #94: replaces the task's pending field push with the board's edits against the tracker's last
 * imported values (`synced`): changed title and description, labels added and removed. Nothing
 * left to send (say, after "Use tracker version") leaves no row. Same row rules as enqueueStatus.
 */
export async function enqueueFields(tx: Tx, task: Edited, synced: Synced) {
  await tx
    .delete(s.taskOutbox)
    .where(
      and(
        eq(s.taskOutbox.taskId, task.id),
        eq(s.taskOutbox.op, 'fields'),
        isNull(s.taskOutbox.doneAt),
      ),
    );
  const lower = (xs: string[]) => new Set(xs.map((x) => x.toLowerCase()));
  const had = lower(synced.labels);
  const has = lower(task.labels);
  const payload = {
    ...(task.title !== synced.title && { title: task.title }),
    ...(task.description !== synced.description && { description: task.description }),
    addLabels: task.labels.filter((l) => !had.has(l.toLowerCase())),
    removeLabels: synced.labels.filter((l) => !has.has(l.toLowerCase())),
  };
  if (
    payload.title === undefined &&
    payload.description === undefined &&
    !payload.addLabels.length &&
    !payload.removeLabels.length
  )
    return;
  await insertOutbox(tx, task.id, 'fields', payload, null);
}

/** At most one comment or link per `key`, however often it is called. */
export async function enqueueOutbox(
  tx: Tx,
  taskId: string,
  op: 'comment' | 'link',
  payload: Record<string, unknown>,
  key: string,
) {
  await insertOutbox(tx, taskId, op, payload, key);
}

const pickedIds = async (tx: Tx, sourceId: string) =>
  (
    await tx
      .select({ externalId: s.taskSourceItems.externalId })
      .from(s.taskSourceItems)
      .where(eq(s.taskSourceItems.sourceId, sourceId))
      .orderBy(s.taskSourceItems.createdAt)
  ).map((x) => x.externalId);

// A sync runs at most as long as its lease, so reading edits from that much earlier misses none.
const LEASE_MS = 10 * 60_000;

/** The picked part of a sync command. */
async function picksOf(tx: Tx, source: typeof s.taskSources.$inferSelect) {
  const picked = await pickedIds(tx, source.id);
  const known = picked.length
    ? await tx
        .select({ externalId: s.tasks.externalId })
        .from(s.tasks)
        .where(and(eq(s.tasks.sourceId, source.id), inArray(s.tasks.externalId, picked)))
    : [];
  const imported = new Set(known.map((x) => x.externalId));
  return {
    pickOnly: source.importMode === 'pick',
    picked,
    fresh: picked.filter((id) => !imported.has(id)),
    pickedSince: source.syncedAt
      ? new Date(source.syncedAt.getTime() - LEASE_MS).toISOString()
      : null,
  };
}

/**
 * Takes the ids that pending webhook deliveries name and keeps those already tasks of this source,
 * so a hint never imports an item outside the filter (#68).
 */
async function consumeHints(tx: Tx, sourceId: string) {
  // shortcut: hints past the first 100 are dropped, the list pass is their backstop; carry them over if that ever lags.
  const rows = await tx.execute<{ externalId: string }>(dsql`WITH taken AS (
      UPDATE task_source_deliveries SET consumed_at = now()
      WHERE source_id = ${sourceId} AND consumed_at IS NULL RETURNING external_ids)
    SELECT DISTINCT t.external_id AS "externalId"
    FROM taken, unnest(taken.external_ids) AS hint(id)
    JOIN tasks t ON t.source_id = ${sourceId} AND t.external_id = hint.id
    LIMIT 100`);
  return rows.map((x) => x.externalId);
}

/** Leases each due tracker source and asks the host runner to sync it (credentials stay there). */
export async function taskSourceTick() {
  await db.transaction(async (tx) => {
    const [runner] = await tx.select().from(s.settings).where(eq(s.settings.key, 'runner'));
    if (!runnerOnline(runner?.value as { lastSeen?: string } | undefined)) return;
    const due = await tx
      .update(s.taskSources)
      .set({ nextSyncAt: LEASE, syncStartedAt: dsql`now()`, syncLeaseId: dsql`gen_random_uuid()` })
      .where(
        and(
          ne(s.taskSources.kind, 'local'),
          // #287: an archived tracker neither imports nor pushes its outbox.
          isNull(s.taskSources.archivedAt),
          lte(s.taskSources.nextSyncAt, dsql`now()`),
          // One sync per source at a time, or an outbox row could be pushed twice.
          or(
            isNull(s.taskSources.syncStartedAt),
            lte(s.taskSources.syncStartedAt, dsql`now() - interval '10 minutes'`),
          ),
        ),
      )
      .returning();
    for (const source of due) {
      const [connection] = source.connectionId
        ? await tx
            .select({
              name: s.connections.name,
              kind: s.connections.kind,
              appId: s.connections.appId,
              credentialRef: s.connections.credentialRef,
              sealed: s.connections.sealedSecret,
              keyId: s.connections.keyId,
              credentialSource: s.connections.credentialSource,
            })
            .from(s.connections)
            .where(eq(s.connections.id, source.connectionId))
        : [];
      const outbox = await tx
        .select({
          id: s.taskOutbox.id,
          externalId: s.tasks.externalId,
          op: s.taskOutbox.op,
          payload: s.taskOutbox.payload,
          key: s.taskOutbox.key,
        })
        .from(s.taskOutbox)
        .innerJoin(s.tasks, eq(s.tasks.id, s.taskOutbox.taskId))
        .where(
          and(
            eq(s.tasks.sourceId, source.id),
            isNull(s.taskOutbox.doneAt),
            lt(s.taskOutbox.attempts, MAX_ATTEMPTS),
          ),
        )
        .orderBy(s.taskOutbox.createdAt)
        .limit(50);
      const active = await tx
        .select({ externalId: s.tasks.externalId })
        .from(s.tasks)
        .where(
          and(eq(s.tasks.sourceId, source.id), inArray(s.tasks.status, ['in_progress', 'review'])),
        )
        .orderBy(s.tasks.createdAt)
        .limit(100);
      // A source that cannot build a command records why and must not stop the other sources.
      const parsed = taskSourceSyncCommandSchema.safeParse({
        sourceId: source.id,
        kind: source.kind,
        config: source.config,
        connection: connection ?? null,
        cursor: source.cursor,
        outbox,
        active: active.flatMap((t) => (t.externalId ? [t.externalId] : [])),
        hinted: await consumeHints(tx, source.id),
        ...(await picksOf(tx, source)),
        leaseId: source.syncLeaseId ?? undefined,
      });
      if (!parsed.success) {
        await tx
          .update(s.taskSources)
          .set({
            syncStartedAt: null,
            syncLeaseId: null,
            lastError: redact(parsed.error.issues.map((x) => x.message).join('; ')).slice(0, 1000),
            lastErrorAt: new Date(),
          })
          .where(eq(s.taskSources.id, source.id));
        continue;
      }
      const payload = parsed.data;
      await tx.insert(s.commands).values({ type: 'task-source-sync', payload });
    }
  });
}

/** A report names a lease that is no longer the source's; reports without one are trusted. */
const isStale = (reported: string | undefined, current: string | null) =>
  !!reported && reported !== current;

/** Whether the task still has the priority the tracker gave it last, so a sync may change it (#227). */
const priorityUntouched = dsql`tasks.priority = coalesce(tasks.synced->>'priority', 'none')`;

/** #227: sets only the priority of known tasks, for issues that did not change since the last sync. */
async function applyPriorities(tx: Tx, sourceId: string, tasks: ExternalTask[]) {
  for (const priority of taskPriorities) {
    const ids = tasks.filter((t) => t.priority === priority).map((t) => t.externalId);
    if (!ids.length) continue;
    await tx
      .update(s.tasks)
      .set({
        priority: dsql`CASE WHEN ${priorityUntouched} THEN ${priority} ELSE tasks.priority END`,
        synced: dsql`tasks.synced || jsonb_build_object('priority', ${priority}::text)`,
      })
      .where(and(eq(s.tasks.sourceId, sourceId), inArray(s.tasks.externalId, ids)));
  }
}

/** Settles the outbox report, upserts one page and moves the cursor, all in one transaction. */
export async function applySyncResult(sourceId: string, raw: unknown) {
  const result = taskSourceSyncResultSchema.parse(raw);
  await db.transaction(async (tx) => {
    const [source] = await tx
      .select({
        kind: s.taskSources.kind,
        importMode: s.taskSources.importMode,
        leaseId: s.taskSources.syncLeaseId,
      })
      .from(s.taskSources)
      .where(eq(s.taskSources.id, sourceId))
      .for('update');
    if (!source) throw new NotFoundError('Task source not found');
    if (source.kind === 'local') throw new Error('The local task source does not sync');
    // A page from a sync whose lease another one took over (#53) still settles what it pushed,
    // so nothing is pushed twice, but leaves the tasks, cursor and lease to the newer sync.
    const stale = isStale(result.leaseId, source.leaseId);
    const ownRow = dsql`${s.taskOutbox.taskId} IN (SELECT id FROM tasks WHERE source_id = ${sourceId})`;
    const pending = and(isNull(s.taskOutbox.doneAt), ownRow);
    if (result.delivered.length)
      await tx
        .update(s.taskOutbox)
        .set({ doneAt: new Date() })
        .where(and(inArray(s.taskOutbox.id, result.delivered), pending));
    for (const { id, error } of result.failed)
      await tx
        .update(s.taskOutbox)
        .set({ attempts: dsql`${s.taskOutbox.attempts} + 1`, lastError: redact(error) })
        .where(and(eq(s.taskOutbox.id, id), pending));
    if (stale) return;
    // One row per external id, or ON CONFLICT would touch the same row twice.
    let tasks = [...new Map(result.tasks.map((t) => [t.externalId, t])).values()];
    // A sync leased before the source switched to `pick` must not import the rest.
    if (source.importMode === 'pick') {
      const picked = new Set(await pickedIds(tx, sourceId));
      tasks = tasks.filter((t) => picked.has(t.externalId));
    }
    // An item that left the filter still updates its task (status, title, labels), never imports.
    const outside = tasks.filter((t) => t.updateOnly).map((t) => t.externalId);
    if (outside.length) {
      const known = new Set(
        (
          await tx
            .select({ externalId: s.tasks.externalId })
            .from(s.tasks)
            .where(and(eq(s.tasks.sourceId, sourceId), inArray(s.tasks.externalId, outside)))
        ).map((x) => x.externalId),
      );
      tasks = tasks.filter((t) => !t.updateOnly || known.has(t.externalId));
    }
    await applyPriorities(
      tx,
      sourceId,
      tasks.filter((t) => t.priorityOnly),
    );
    tasks = tasks.filter((t) => !t.priorityOnly);
    if (tasks.length)
      await tx
        .insert(s.tasks)
        .values(
          tasks.map((t) => ({
            sourceId,
            externalId: t.externalId,
            externalUrl: t.url,
            externalKey: t.key ?? null,
            title: t.title,
            description: t.description,
            status: t.status,
            inferredStatus: t.statusInferred ? t.status : null,
            labels: t.labels ?? [],
            milestone: t.milestone ?? null,
            priority: t.priority ?? 'none',
            synced: {
              title: t.title,
              description: t.description,
              labels: t.labels ?? [],
              ...(t.priority && { priority: t.priority }),
            },
            syncedAt: new Date(),
          })),
        )
        .onConflictDoUpdate({
          target: [s.tasks.sourceId, s.tasks.externalId],
          // #93: a field edited on the board keeps the board's value; the rest follow the tracker.
          set: {
            title: dsql`CASE WHEN tasks.synced IS NULL OR tasks.title = tasks.synced->>'title'
              THEN excluded.title ELSE tasks.title END`,
            description: dsql`CASE WHEN tasks.synced IS NULL
              OR tasks.description = tasks.synced->>'description'
              THEN excluded.description ELSE tasks.description END`,
            externalUrl: dsql`excluded.external_url`,
            externalKey: dsql`excluded.external_key`,
            labels: dsql`CASE WHEN tasks.synced IS NULL OR to_jsonb(tasks.labels) = tasks.synced->'labels'
              THEN excluded.labels ELSE tasks.labels END`,
            // #227: a tracker without priorities sends none, and the board's stays.
            priority: dsql`CASE WHEN excluded.synced ? 'priority' AND ${priorityUntouched}
              THEN excluded.priority ELSE tasks.priority END`,
            synced: dsql`excluded.synced`,
            milestone: dsql`excluded.milestone`,
            syncedAt: dsql`now()`,
            // The tracker wins unless a local status change is still waiting to be pushed.
            status: dsql`CASE WHEN EXISTS (SELECT 1 FROM task_outbox o WHERE o.task_id = tasks.id
              AND o.op = 'status' AND o.done_at IS NULL AND o.attempts < ${MAX_ATTEMPTS})
              THEN tasks.status ELSE excluded.status END`,
            inferredStatus: dsql`excluded.inferred_status`,
          },
        });
    // A cyclic edge is skipped and reported, so one bad issue does not fail the page.
    const cycles = await syncDependencies(tx, sourceId, tasks);
    const lastError = cycles.length
      ? redact(`Skipped dependency cycle: ${cycles.join('; ')}`).slice(0, 1000)
      : null;
    await tx
      .update(s.taskSources)
      .set({
        // A filter saved during this sync reset the cursor; its pages must not put one back.
        cursor: dsql`CASE
          WHEN cursor IS NULL AND sync_started_at IS NOT NULL AND next_sync_at <= now() THEN NULL
          ELSE ${result.cursor}::text END`,
        lastError,
        lastErrorAt: lastError ? new Date() : null,
        ...(result.done
          ? { syncedAt: dsql`now()`, nextSyncAt: NEXT_SYNC, syncStartedAt: null, syncLeaseId: null }
          : // Still working: renew the lease so no second sync starts meanwhile (#53). A due
            // time already reached is a "Sync now" or filter-reset mark and stays as it is.
            {
              syncStartedAt: dsql`now()`,
              nextSyncAt: dsql`CASE WHEN next_sync_at > now() THEN ${LEASE} ELSE next_sync_at END`,
            }),
      })
      .where(eq(s.taskSources.id, sourceId));
  });
}

/** The runner could not run a sync; keep the reason on the source. The lease already delays the retry. */
export async function recordSyncFailure(sourceId: string, raw: unknown) {
  const { error, leaseId } = taskSourceFailureSchema.parse(raw);
  const [source] = await db
    .select({ leaseId: s.taskSources.syncLeaseId })
    .from(s.taskSources)
    .where(eq(s.taskSources.id, sourceId));
  if (!source) throw new NotFoundError('Task source not found');
  // An expired sync's failure must not release the lease of the sync that took over (#53).
  if (isStale(leaseId, source.leaseId)) return;
  await db
    .update(s.taskSources)
    .set({
      lastError: redact(error),
      lastErrorAt: new Date(),
      syncStartedAt: null,
      syncLeaseId: null,
    })
    .where(eq(s.taskSources.id, sourceId));
}

/**
 * Board edits, for every source (#93). A sync keeps an edited title, description, labels or priority
 * (see `synced`); all but the priority, and status, are pushed back to the tracker (#94).
 */
export async function patchTask(id: string, raw: unknown) {
  const patch = patchSchema(taskSchema).parse(raw);
  return db.transaction(async (tx) => {
    const [task] = await tx
      .select({ kind: s.taskSources.kind, status: s.tasks.status })
      .from(s.tasks)
      .innerJoin(s.taskSources, eq(s.taskSources.id, s.tasks.sourceId))
      .where(eq(s.tasks.id, id))
      .for('update', { of: s.tasks });
    if (!task) throw new NotFoundError('Task not found');
    if (patch.goalId) await assertGoal(tx, patch.goalId);
    const [row] = await tx
      .update(s.tasks)
      // #219: a status a person sets is no longer the tracker's guess, so it starts a trigger.
      .set({ ...patch, ...(patch.status && { inferredStatus: null }) })
      .where(eq(s.tasks.id, id))
      .returning();
    // #94: brief and label edits of an imported task go back to its tracker.
    const briefEdit =
      patch.title !== undefined || patch.description !== undefined || patch.labels !== undefined;
    if (briefEdit && row.synced) await enqueueFields(tx, row, row.synced);
    // An unchanged status pushes nothing, so repeating the same edit changes nothing.
    if (patch.status && patch.status !== task.status)
      await enqueueStatus(tx, id, patch.status, task.status === 'done');
    return row;
  });
}

export const taskRoutes = Router();
const uuid = (raw: string) => z.guid().parse(raw);
taskRoutes.get('/task-sources', async (_req, res) => {
  res.json(await listTaskSources());
});
taskRoutes.post('/task-sources', async (req, res) => {
  res.status(201).json(await createTaskSource(req.body));
});
taskRoutes.patch('/task-sources/:id', async (req, res) => {
  res.json(await updateTaskSource(uuid(req.params.id), req.body));
});
taskRoutes.post('/task-sources/:id/sync-now', async (req, res) => {
  await syncTaskSourceNow(uuid(req.params.id));
  res.status(202).json({ ok: true });
});
taskRoutes.post('/task-sources/:id/retry-pushes', async (req, res) => {
  res.status(202).json(await retryPushes({ sourceId: uuid(req.params.id) }));
});
taskRoutes.get('/tasks/:id/failed-pushes', async (req, res) => {
  res.json(await failedPushes(uuid(req.params.id)));
});
taskRoutes.post('/tasks/:id/retry-pushes', async (req, res) => {
  res.status(202).json(await retryPushes({ taskId: uuid(req.params.id) }));
});
taskRoutes.post('/task-sources/:id/import', async (req, res) => {
  res.status(202).json(await importTaskSourceItems(uuid(req.params.id), req.body));
});
taskRoutes.patch('/tasks/:id', async (req, res) => {
  res.json(await patchTask(uuid(req.params.id), req.body));
});
taskRoutes.get('/tasks/:id/comments', async (req, res) => {
  res.json(await listTaskComments(uuid(req.params.id)));
});
taskRoutes.post('/tasks/:id/comments', async (req, res) => {
  await postComment(uuid(req.params.id), req.body);
  res.status(202).json({ ok: true });
});
taskRoutes.get('/tasks/:id/dependencies', async (req, res) => {
  res.json(await listDependencies(uuid(req.params.id)));
});
taskRoutes.put('/tasks/:id/dependencies', async (req, res) => {
  res.json(await putDependencies(uuid(req.params.id), req.body));
});
taskRoutes.post('/runner/task-sources/:id/sync', async (req, res) => {
  await applySyncResult(uuid(req.params.id), req.body);
  res.json({ ok: true });
});
taskRoutes.post('/runner/task-sources/:id/comments', async (req, res) => {
  await applyComments(uuid(req.params.id), req.body);
  res.json({ ok: true });
});
taskRoutes.post('/runner/task-sources/:id/failure', async (req, res) => {
  await recordSyncFailure(uuid(req.params.id), req.body);
  res.json({ ok: true });
});
