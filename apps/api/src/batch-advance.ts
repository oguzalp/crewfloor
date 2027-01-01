import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import {
  batchFilterSchema,
  batchPauseTitles,
  heldBy,
  itemStatusOf,
  nextItems,
  type BatchApproval,
  type BatchItemState,
  type BatchState,
  type BatchPauseReason,
  type BatchStatus,
  type KillSwitch,
} from '@crewfloor/shared';
import { sql } from './db.js';
import { createInstance } from './workflows.js';
import { closeFinishedGoal } from './goals.js';
import { refillBatch, taken } from './batches.js';
import { errorText, loadKillSwitch, lockWorkflows, startGuarded } from './workflow-steps.js';

type EventData = Record<string, string | number | null>;
type Batch = {
  id: string;
  name: string;
  workflow_id: string;
  started_by: string | null;
  status: BatchStatus;
  max_parallel: number;
  max_escalations: number;
  escalations: number;
  rolling: boolean;
  source_id: string | null;
  filter: unknown;
  exclude_labels: string[];
  max_tasks: number | null;
};

/** Batch events have no run; the source id keeps each one single. */
export const batchEvent = (
  tx: TransactionSql,
  batchId: string,
  type: 'batch_started' | 'batch_item_started' | 'batch_paused' | 'batch_done',
  key: string,
  data: EventData = {},
) =>
  tx`INSERT INTO events(id,run_id,source_id,sequence,type,data)
    VALUES(${randomUUID()},NULL,${`batch:${batchId}:${key}`},0,${type},${tx.json({ batchId, ...data })})
    ON CONFLICT DO NOTHING`;

/** Mirrors each started item's instance; returns the reasons of items that just escalated. */
async function syncItems(tx: TransactionSql, batchId: string) {
  const rows = await tx<
    {
      taskId: string;
      status: string;
      reason: string | null;
      iStatus: string;
      iReason: string | null;
      moved: boolean;
    }[]
  >`SELECT bi.task_id AS "taskId", bi.status, bi.reason, i.status AS "iStatus", i.reason AS "iReason",
      i.updated_at > bi.updated_at AS moved
    FROM batch_items bi JOIN workflow_instances i ON i.id = bi.instance_id
    WHERE bi.batch_id=${batchId} AND bi.status IN ('running','waiting','escalated')`;
  const escalated: (string | null)[] = [];
  for (const row of rows) {
    const next = itemStatusOf({ status: row.iStatus, reason: row.iReason });
    // Touching an unchanged item too keeps batchesToAdvance() from picking the batch again.
    if (next.status === row.status && next.reason === row.reason && !row.moved) continue;
    if (next.status === 'escalated' && row.status !== 'escalated') escalated.push(next.reason);
    await tx`UPDATE batch_items SET status=${next.status}, reason=${next.reason}, updated_at=now()
      WHERE batch_id=${batchId} AND task_id=${row.taskId}`;
  }
  return escalated;
}

/** Pending items' dependencies that are not done (a ref not imported yet counts as open). */
async function openDependencies(tx: TransactionSql, batchId: string) {
  const rows = await tx<{ taskId: string; n: number }[]>`
    SELECT d.task_id AS "taskId", count(*)::int AS n FROM task_dependencies d
    JOIN batch_items bi ON bi.task_id = d.task_id AND bi.batch_id=${batchId} AND bi.status='pending'
    LEFT JOIN tasks t ON t.id = d.depends_on_task_id
    WHERE t.id IS NULL OR t.status <> 'done' GROUP BY d.task_id`;
  return Object.fromEntries(rows.map((r) => [r.taskId, r.n]));
}

/** #222: whether a pending item waits for a task this batch finished and a person has yet to review. */
const waitsForReview = async (tx: TransactionSql, batchId: string) =>
  (
    await tx`SELECT 1 FROM batch_items bi JOIN task_dependencies d ON d.task_id = bi.task_id
      JOIN tasks t ON t.id = d.depends_on_task_id AND t.status = 'review'
      JOIN batch_items done ON done.task_id = t.id AND done.batch_id = bi.batch_id
        AND done.status = 'done'
      WHERE bi.batch_id=${batchId} AND bi.status='pending' LIMIT 1`
  ).length > 0;

const budgetStopped = async (tx: TransactionSql, batchId: string) =>
  (
    await tx`SELECT 1 FROM batch_items bi JOIN workflow_instances i ON i.id = bi.instance_id
      JOIN runs r ON r.id = i.current_run_id WHERE bi.batch_id=${batchId}
      AND bi.status IN ('running','waiting') AND r.status='queued' AND r.reason='budget' LIMIT 1`
  ).length > 0;

/** True when some step of the workflow has agents and the kill switch holds every one of them. */
async function killSwitchHolds(tx: TransactionSql, workflowId: string, killSwitch: KillSwitch) {
  if (killSwitch.all) return true;
  if (!killSwitch.agents.length && !killSwitch.departments.length) return false;
  const steps =
    await tx`SELECT target_kind, target FROM workflow_steps WHERE workflow_id=${workflowId}`;
  for (const step of steps) {
    const agents = await tx<{ id: string; departmentId: string | null }[]>`
      SELECT id, department_id AS "departmentId" FROM agents WHERE archived_at IS NULL
      AND ${step.target_kind === 'agent' ? tx`id::text = ${step.target}` : tx`role = ${step.target}`}`;
    const held = agents.every((a) =>
      heldBy(killSwitch, { agentId: a.id, departmentId: a.departmentId }),
    );
    if (agents.length && held) return true;
  }
  return false;
}

/**
 * Pauses the batch. An automatic pause also asks the inbox once (Resume / Cancel); the item lands
 * on the batch's latest finished run, because approvals need a run.
 */
export async function pauseBatch(tx: TransactionSql, batchId: string, reason: BatchPauseReason) {
  const [batch] = await tx`UPDATE batches SET status='paused', pause_reason=${reason}
    WHERE id=${batchId} RETURNING name`;
  await batchEvent(tx, batchId, 'batch_paused', `paused:${randomUUID()}`, { reason });
  if (reason === 'user') return;
  const [open] = await tx`SELECT 1 FROM approvals WHERE decision IS NULL
    AND request->>'kind'='batch' AND request->>'batchId'=${batchId}`;
  if (open) return;
  const [run] = await tx`SELECT r.id FROM batch_items bi
    JOIN runs r ON r.input->>'workflowInstanceId' = bi.instance_id::text
    WHERE bi.batch_id=${batchId} AND r.status IN ('completed','failed','cancelled','interrupted')
    ORDER BY r.updated_at DESC LIMIT 1`;
  // shortcut: before any run of the batch ended there is no run to carry the item; the batch shows its pause reason.
  if (!run) return;
  const request: BatchApproval = {
    kind: 'batch',
    batchId,
    reason,
    title: `${batchPauseTitles[reason]} (${batch.name})`,
  };
  await tx`INSERT INTO approvals(id,run_id,request) VALUES(${randomUUID()},${run.id},${tx.json(request)})`;
}

/**
 * Starts the item's workflow instance. An instance the workflow trigger already made for the task
 * is adopted; a task held by another workflow is skipped. The next advance mirrors the instance.
 */
async function startItem(tx: TransactionSql, batch: Batch, taskId: string, killSwitch: KillSwitch) {
  let instanceId = await createInstance(tx, batch.workflow_id, taskId, batch.started_by);
  if (instanceId) await startGuarded(tx, instanceId, killSwitch);
  else {
    const [existing] = await tx<{ id: string }[]>`
      SELECT id FROM workflow_instances WHERE workflow_id=${batch.workflow_id} AND task_id=${taskId}
        AND status IN ('running','waiting','escalated')`;
    instanceId = existing?.id;
  }
  const status = instanceId ? 'running' : 'skipped';
  await tx`UPDATE batch_items SET instance_id=${instanceId ?? null}, status=${status},
    reason=${instanceId ? null : 'in_workflow'}, updated_at=now()
    WHERE batch_id=${batch.id} AND task_id=${taskId}`;
  if (instanceId)
    await batchEvent(tx, batch.id, 'batch_item_started', `item:${taskId}`, { taskId, instanceId });
}

/**
 * The `batch-advance` job. Serialised with workflow ticks and other advances by the workflows
 * lock and the batch row lock, so two jobs never start the same item.
 */
export async function advanceBatch(batchId: string) {
  await sql.begin(async (tx) => {
    await lockWorkflows(tx);
    const [batch] = await tx<Batch[]>`SELECT * FROM batches WHERE id=${batchId} FOR UPDATE`;
    if (!batch || batch.status === 'draft' || batch.status === 'done') return;
    await tx`UPDATE batches SET last_error=NULL, last_error_at=NULL
      WHERE id=${batchId} AND last_error IS NOT NULL`;
    const escalated = await syncItems(tx, batchId);
    const escalations = batch.escalations + escalated.length;
    if (escalated.length)
      await tx`UPDATE batches SET escalations=${escalations} WHERE id=${batchId}`;
    if (batch.status !== 'running') return;
    const killSwitch = await loadKillSwitch(tx);
    const hold =
      escalated.includes('budget') || (await budgetStopped(tx, batchId))
        ? 'budget'
        : (await killSwitchHolds(tx, batch.workflow_id, killSwitch))
          ? 'kill_switch'
          : null;
    // #65: a rolling batch takes the tasks that match it now; the 60 s catch-up comes here too.
    // #154: so does a goal batch, but it ends once nothing is left.
    const { goalId } = batchFilterSchema.parse(batch.filter);
    if (batch.rolling || goalId) await refillBatch(tx, batch);
    const items = await tx<
      BatchItemState[]
    >`SELECT bi.task_id AS "taskId", bi.position, bi.status, t.priority
      FROM batch_items bi JOIN tasks t ON t.id = bi.task_id WHERE bi.batch_id=${batchId}`;
    const state: BatchState = {
      status: batch.status,
      maxParallel: batch.max_parallel,
      maxEscalations: batch.max_escalations,
      escalations,
      hold,
      inReview: await waitsForReview(tx, batchId),
    };
    const next = nextItems(state, items, await openDependencies(tx, batchId));
    // #65: an empty rolling batch stays running and waits for matching tasks.
    // #93: unless it already took its task limit; then it ends like a fixed batch.
    if (next.done && batch.rolling && !(batch.max_tasks && taken(items) >= batch.max_tasks)) return;
    if (next.done) {
      await tx`UPDATE batches SET status='done', ended_at=now() WHERE id=${batchId}`;
      if (goalId) await closeFinishedGoal(tx, goalId);
      const counts = Object.fromEntries(
        ['done', 'escalated', 'skipped'].map((s) => [
          s,
          items.filter((x) => x.status === s).length,
        ]),
      );
      return batchEvent(tx, batchId, 'batch_done', 'done', counts);
    }
    if (next.pause) return pauseBatch(tx, batchId, next.pause);
    for (const taskId of next.start) await startItem(tx, batch, taskId, killSwitch);
  });
}

/** Keeps the reason a job failed on the batch; pg-boss retries the job. */
export async function recordBatchError(batchId: string, e: unknown) {
  await sql`UPDATE batches SET last_error=${errorText(e)}, last_error_at=now() WHERE id=${batchId}`;
}

/**
 * Batches the worker should advance: `all` = every open one (the catch-up); otherwise only those
 * with an item whose instance moved since the item was written (a step ended, an escalation).
 */
export async function batchesToAdvance(all: boolean) {
  const rows = all
    ? await sql<{ id: string }[]>`SELECT b.id FROM batches b WHERE b.status IN ('running','paused')
        OR b.status='cancelled' AND EXISTS (SELECT 1 FROM batch_items bi WHERE bi.batch_id=b.id
          AND bi.status IN ('running','waiting'))`
    : await sql<{ id: string }[]>`SELECT DISTINCT bi.batch_id AS id FROM batch_items bi
        JOIN batches b ON b.id = bi.batch_id JOIN workflow_instances i ON i.id = bi.instance_id
        WHERE b.status IN ('running','paused','cancelled') AND bi.status IN ('running','waiting','escalated')
          AND i.updated_at > bi.updated_at`;
  return rows.map((r) => r.id);
}
