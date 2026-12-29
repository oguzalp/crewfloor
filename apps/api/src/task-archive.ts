import { Router } from 'express';
import type { TransactionSql } from 'postgres';
import { z } from 'zod';
import { sql } from './db.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';
import { lockWorkflows } from './workflow-steps.js';

const ACTIVE = ['queued', 'dispatching', 'running', 'waiting_approval'];
const OPEN = ['running', 'waiting', 'escalated'];

/**
 * Archive takes a task off the board, out of workflow triggers and batches; its runs, comments
 * and workflow history stay. Refused while a run or a workflow is still working on it. A tracker
 * sync never restores an archived task.
 */
export async function setTaskArchived(id: string, archived: boolean) {
  await sql.begin(async (tx) => {
    await lockWorkflows(tx);
    const [task] = await tx`SELECT id FROM tasks WHERE id=${id} FOR UPDATE`;
    if (!task) throw new NotFoundError('Task not found');
    if (archived) await refuseBusy(tx, [id]);
    if (archived)
      await tx`UPDATE tasks SET archived_at=coalesce(archived_at, now()) WHERE id=${id}`;
    else await tx`UPDATE tasks SET archived_at=NULL WHERE id=${id}`;
  });
}

/**
 * Archives every done task with no active work, optionally of one source; returns the count. With
 * `projectId` the tasks in other projects' goals stay, as they are not on that project's board.
 */
export async function archiveDoneTasks(sourceId?: string, projectId?: string) {
  return sql.begin(async (tx) => {
    await lockWorkflows(tx);
    const rows = await tx`UPDATE tasks t SET archived_at=now()
      WHERE t.status='done' AND t.archived_at IS NULL
        ${sourceId ? tx`AND t.source_id=${sourceId}` : tx``}
        ${
          projectId
            ? tx`AND NOT EXISTS (SELECT 1 FROM goals g
                WHERE g.id=t.goal_id AND g.project_id<>${projectId})`
            : tx``
        }
        AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.task_id=t.id AND r.status IN ${tx(ACTIVE)})
        AND NOT EXISTS (SELECT 1 FROM workflow_instances i
          WHERE i.task_id=t.id AND i.status IN ${tx(OPEN)})
      RETURNING t.id`;
    return rows.length;
  });
}

/** Only a local task that never ran and never entered a workflow can be deleted. */
export async function deleteTask(id: string) {
  await sql.begin(async (tx) => {
    const [task] = await tx`SELECT t.id, s.kind FROM tasks t
      JOIN task_sources s ON s.id = t.source_id WHERE t.id=${id} FOR UPDATE OF t`;
    if (!task) throw new NotFoundError('Task not found');
    if (task.kind !== 'local')
      throw new ConflictError('A tracker owns this task; archive it here or close it there');
    const [use] = await tx`SELECT
      (SELECT count(*)::int FROM runs WHERE task_id=${id}) +
      (SELECT count(*)::int FROM workflow_instances WHERE task_id=${id}) AS n`;
    if (use.n)
      throw new ConflictError('This task has runs or workflow history; archive it instead');
    await tx`DELETE FROM tasks WHERE id=${id}`;
  });
}

async function refuseBusy(tx: TransactionSql, ids: string[]) {
  const [busy] = await tx`SELECT
    (SELECT count(*)::int FROM runs WHERE task_id IN ${tx(ids)} AND status IN ${tx(ACTIVE)}) AS runs,
    (SELECT count(*)::int FROM workflow_instances WHERE task_id IN ${tx(ids)}
      AND status IN ${tx(OPEN)}) AS instances`;
  if (busy.runs) throw new ConflictError('A run is still working on this task; stop it first');
  if (busy.instances)
    throw new ConflictError('A workflow is still open on this task; cancel it first');
}

export const taskArchiveRoutes = Router();
const uuid = (raw: unknown) => z.guid().parse(raw);

taskArchiveRoutes.post('/tasks/:id/archive', async (req, res) => {
  await setTaskArchived(uuid(req.params.id), true);
  res.json({ ok: true });
});
taskArchiveRoutes.post('/tasks/:id/unarchive', async (req, res) => {
  await setTaskArchived(uuid(req.params.id), false);
  res.json({ ok: true });
});
taskArchiveRoutes.post('/tasks/archive-done', async (req, res) => {
  const { sourceId, projectId } = z
    .object({ sourceId: z.guid().optional(), projectId: z.guid().optional() })
    .parse(req.body ?? {});
  res.json({ archived: await archiveDoneTasks(sourceId, projectId) });
});
taskArchiveRoutes.get('/tasks-archived', async (_req, res) => {
  res.json(
    await sql`SELECT id, title, status, source_id AS "sourceId", external_url AS "externalUrl",
      archived_at AS "archivedAt" FROM tasks WHERE archived_at IS NOT NULL
      ORDER BY archived_at DESC LIMIT 200`,
  );
});
taskArchiveRoutes.delete('/tasks/:id', async (req, res) => {
  await deleteTask(uuid(req.params.id));
  res.json({ ok: true });
});
