import { z } from 'zod';
import { and, eq, inArray, isNotNull, isNull, ne, or, sql as dsql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { findCycle, parseDependsOn, type ExternalTask } from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';

type Edge = [string, string];
type Dependency = { ref: string; taskId: string | null };

// shortcut: loads every resolved edge for the cycle check; fine for one user's board, page it past ~100k rows.
async function resolvedEdges(tx: Tx): Promise<Edge[]> {
  const rows = await tx
    .select({ from: s.taskDependencies.taskId, to: s.taskDependencies.dependsOnTaskId })
    .from(s.taskDependencies)
    .where(isNotNull(s.taskDependencies.dependsOnTaskId));
  return rows.map((r) => [r.from, r.to!]);
}

/** "Fix login → Ship release → Fix login": the cycle by task title. */
async function cycleText(tx: Tx, cycle: string[]) {
  const rows = await tx
    .select({ id: s.tasks.id, title: s.tasks.title })
    .from(s.tasks)
    .where(inArray(s.tasks.id, cycle));
  const titles = new Map(rows.map((r) => [r.id, r.title]));
  return cycle.map((id) => titles.get(id) ?? id).join(' → ');
}

/**
 * Replaces the task's dependency rows. An edge that would close a cycle is not stored; its cycle
 * is returned. `edges` is the caller's in-memory copy of the resolved edges and is kept current.
 */
async function replaceDependencies(tx: Tx, taskId: string, deps: Dependency[], edges: Edge[]) {
  await tx.delete(s.taskDependencies).where(eq(s.taskDependencies.taskId, taskId));
  edges.splice(0, edges.length, ...edges.filter(([from]) => from !== taskId));
  const cycles: string[][] = [];
  const rows = [];
  for (const dep of deps) {
    const cycle = dep.taskId && findCycle(edges, taskId, dep.taskId);
    if (cycle) {
      cycles.push(cycle);
      continue;
    }
    if (dep.taskId) edges.push([taskId, dep.taskId]);
    rows.push({ taskId, dependsOnTaskId: dep.taskId, dependsOnRef: dep.ref });
  }
  if (rows.length) await tx.insert(s.taskDependencies).values(rows);
  return cycles;
}

// GitHub refs are "#12" and the adapter's external id is "12"; Linear refs are the external id.
const externalIdOf = (ref: string) => ref.replace(/^#/, '');

/**
 * Stores the dependencies of one synced page (Linear `blockedBy`, else `Depends on #n` lines) and
 * resolves earlier rows that waited for a task of this page. Returns the skipped cycles as text.
 */
export async function syncDependencies(tx: Tx, sourceId: string, tasks: ExternalTask[]) {
  const wanted = tasks.map((t) => ({
    externalId: t.externalId,
    refs: t.blockedBy ?? parseDependsOn(t.description),
  }));
  const lookup = [...new Set(wanted.flatMap((w) => [w.externalId, ...w.refs.map(externalIdOf)]))];
  if (!lookup.length) return [];
  const found = await tx
    .select({ id: s.tasks.id, externalId: s.tasks.externalId })
    .from(s.tasks)
    .where(and(eq(s.tasks.sourceId, sourceId), inArray(s.tasks.externalId, lookup)));
  const byExternalId = new Map(found.map((r) => [r.externalId, r.id]));
  const edges = await resolvedEdges(tx);
  const cycles: string[][] = [];
  for (const w of wanted) {
    const deps = w.refs.map((ref) => ({
      ref,
      taskId: byExternalId.get(externalIdOf(ref)) ?? null,
    }));
    cycles.push(...(await replaceDependencies(tx, byExternalId.get(w.externalId)!, deps, edges)));
  }
  const pending = await tx.execute<{ taskId: string; ref: string; dependsOn: string }>(dsql`
    SELECT d.task_id AS "taskId", d.depends_on_ref AS ref, t.id AS "dependsOn"
    FROM task_dependencies d JOIN tasks owner ON owner.id = d.task_id
    JOIN tasks t ON t.source_id = owner.source_id AND t.external_id = ltrim(d.depends_on_ref, '#')
    WHERE d.depends_on_task_id IS NULL AND owner.source_id = ${sourceId}`);
  for (const p of pending) {
    const cycle = findCycle(edges, p.taskId, p.dependsOn);
    const row = and(
      eq(s.taskDependencies.taskId, p.taskId),
      eq(s.taskDependencies.dependsOnRef, p.ref),
    );
    if (cycle) {
      cycles.push(cycle);
      await tx.delete(s.taskDependencies).where(row);
      continue;
    }
    edges.push([p.taskId, p.dependsOn]);
    await tx.update(s.taskDependencies).set({ dependsOnTaskId: p.dependsOn }).where(row);
  }
  return Promise.all(cycles.map((c) => cycleText(tx, c)));
}

export const dependenciesSchema = z.object({ refs: z.array(z.guid()).max(50) });

/** Local tasks only: `refs` are task ids. A cycle refuses the whole change and names it. */
export async function putDependencies(taskId: string, raw: unknown) {
  const refs = [...new Set(dependenciesSchema.parse(raw).refs)];
  return db.transaction((tx) => setLocalDependencies(tx, taskId, refs));
}

/** putDependencies() inside the caller's transaction (`create_task` adds a task and its edges at once). */
export async function setLocalDependencies(tx: Tx, taskId: string, refs: string[]) {
  const [task] = await tx
    .select({ kind: s.taskSources.kind })
    .from(s.tasks)
    .innerJoin(s.taskSources, eq(s.taskSources.id, s.tasks.sourceId))
    .where(eq(s.tasks.id, taskId))
    .for('update', { of: s.tasks });
  if (!task) throw new NotFoundError('Task not found');
  if (task.kind !== 'local')
    throw new Error('Dependencies of a tracker task come from the tracker; edit them there.');
  const existing = refs.length
    ? await tx.select({ id: s.tasks.id }).from(s.tasks).where(inArray(s.tasks.id, refs))
    : [];
  const missing = refs.find((ref) => !existing.some((r) => r.id === ref));
  if (missing) throw new NotFoundError(`Task ${missing} not found`);
  const deps = refs.map((ref) => ({ ref, taskId: ref }));
  const [cycle] = await replaceDependencies(tx, taskId, deps, await resolvedEdges(tx));
  if (cycle) throw new Error(`Dependency cycle: ${await cycleText(tx, cycle)}`);
  return { taskId, refs };
}

/** What a task waits for: resolved tasks with title and status, or a ref not imported yet. */
export async function listDependencies(taskId: string) {
  const [task] = await db.select({ id: s.tasks.id }).from(s.tasks).where(eq(s.tasks.id, taskId));
  if (!task) throw new NotFoundError('Task not found');
  return db
    .select({
      ref: s.taskDependencies.dependsOnRef,
      taskId: s.taskDependencies.dependsOnTaskId,
      title: s.tasks.title,
      status: s.tasks.status,
    })
    .from(s.taskDependencies)
    .leftJoin(s.tasks, eq(s.tasks.id, s.taskDependencies.dependsOnTaskId))
    .where(eq(s.taskDependencies.taskId, taskId))
    .orderBy(s.taskDependencies.dependsOnRef);
}

/**
 * #226: every open task's dependencies that are not done, by task id, for the task list (one query,
 * not one per task). A ref not imported yet has no task and counts as open, as a workflow sees it.
 */
export async function listOpenDependencies() {
  const owner = alias(s.tasks, 'owner');
  const rows = await db
    .select({
      owner: s.taskDependencies.taskId,
      ref: s.taskDependencies.dependsOnRef,
      taskId: s.taskDependencies.dependsOnTaskId,
      title: s.tasks.title,
      externalUrl: s.tasks.externalUrl,
    })
    .from(s.taskDependencies)
    .innerJoin(owner, eq(owner.id, s.taskDependencies.taskId))
    .leftJoin(s.tasks, eq(s.tasks.id, s.taskDependencies.dependsOnTaskId))
    .where(
      and(
        isNull(owner.archivedAt),
        ne(owner.status, 'done'),
        or(isNull(s.tasks.id), ne(s.tasks.status, 'done')),
      ),
    )
    .orderBy(s.taskDependencies.dependsOnRef);
  const byTask = new Map<string, Omit<(typeof rows)[number], 'owner'>[]>();
  for (const { owner: id, ...dependency } of rows)
    byTask.set(id, [...(byTask.get(id) ?? []), dependency]);
  return byTask;
}
