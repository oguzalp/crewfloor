import { Router } from 'express';
import { z } from 'zod';
import { eq, sql as dsql } from 'drizzle-orm';
import { db } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';

/**
 * Archive and delete for trackers (#287). Archive stops sync, webhooks and write-back and hides the
 * tracker; the tasks it imported stay. Delete is only for a tracker nothing refers to.
 */
async function trackerFor(tx: Pick<typeof db, 'select'>, id: string) {
  const [source] = await tx
    .select({ kind: s.taskSources.kind, archivedAt: s.taskSources.archivedAt })
    .from(s.taskSources)
    .where(eq(s.taskSources.id, id));
  if (!source) throw new NotFoundError('Task source not found');
  if (source.kind === 'local') throw new ConflictError('The local task source always stays');
  return source;
}

export async function setTrackerArchived(id: string, archived: boolean) {
  await trackerFor(db, id);
  await db
    .update(s.taskSources)
    .set(
      archived
        ? { archivedAt: dsql`coalesce(archived_at, now())`, syncStartedAt: null }
        : // Restored: due at once, so the next tick catches up on what changed meanwhile.
          { archivedAt: null, nextSyncAt: dsql`now()` },
    )
    .where(eq(s.taskSources.id, id));
}

/** Refused while tasks, batches or a workflow trigger refer to the tracker: archive it instead. */
export async function deleteTracker(id: string) {
  await db.transaction(async (tx) => {
    await trackerFor(tx, id);
    await tx.execute(dsql`SELECT 1 FROM task_sources WHERE id = ${id} FOR UPDATE`);
    const [use] = await tx.execute<{ tasks: number; batches: number; workflows: number }>(dsql`
      SELECT (SELECT count(*)::int FROM tasks WHERE source_id = ${id}) AS tasks,
             (SELECT count(*)::int FROM batches WHERE source_id = ${id}) AS batches,
             (SELECT count(*)::int FROM workflows WHERE trigger->>'sourceId' = ${id}) AS workflows`);
    if (use.tasks || use.batches || use.workflows)
      throw new ConflictError(
        use.tasks
          ? `${use.tasks} imported task(s) come from this tracker; archive it instead`
          : use.workflows
            ? 'A workflow trigger uses this tracker; change the workflow or archive the tracker'
            : 'A batch ran over this tracker; archive it instead',
      );
    await tx.delete(s.taskSources).where(eq(s.taskSources.id, id));
  });
}

export const trackerArchiveRoutes = Router();
const uuid = (raw: unknown) => z.guid().parse(raw);

trackerArchiveRoutes.post('/task-sources/:id/archive', async (req, res) => {
  await setTrackerArchived(uuid(req.params.id), true);
  res.json({ ok: true });
});
trackerArchiveRoutes.post('/task-sources/:id/unarchive', async (req, res) => {
  await setTrackerArchived(uuid(req.params.id), false);
  res.json({ ok: true });
});
trackerArchiveRoutes.delete('/task-sources/:id', async (req, res) => {
  await deleteTracker(uuid(req.params.id));
  res.json({ ok: true });
});
