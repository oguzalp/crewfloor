import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import {
  batchApprovalSchema,
  batchCreateSchema,
  BATCH_HOLD_LABELS_KEY,
  holdLabelsSchema,
  batchFilterSchema,
  orderBatch,
  type TaskPriority,
} from '@crewfloor/shared';
import { sql } from './db.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';
import type { Starter } from './own-sign-in.js';
import { assertGoalRuns } from './goals.js';
import { lockWorkflows } from './workflow-steps.js';
import { singleAgentWorkflow } from './single-agent-workflow.js';
import { advanceBatch, batchEvent } from './batch-advance.js';

type Input = Omit<ReturnType<typeof batchCreateSchema.parse>, 'workflowId' | 'agentId'> & {
  workflowId: string;
};
type Task = {
  id: string;
  title: string;
  externalId: string | null;
  status: string;
  labels: string[];
  milestone: number | null;
  priority: TaskPriority;
  goalId: string | null;
  ran: boolean;
  inBatch: boolean;
  /** #222: its agent is done and a person has not looked yet. */
  awaitsReview: boolean;
};

/** Plain 400s instead of foreign-key 500s; the batch runs in its workflow's project. */
async function assertReferences(tx: TransactionSql, input: Input) {
  if (input.sourceId) {
    const [source] = await tx`SELECT id FROM task_sources WHERE id=${input.sourceId}`;
    if (!source) throw new Error('Task source not found');
  }
  const [project] = await tx`SELECT id FROM projects WHERE id=${input.projectId}`;
  if (!project) throw new Error('Project not found');
  const [workflow] =
    await tx`SELECT enabled, project_id FROM workflows WHERE id=${input.workflowId}`;
  if (!workflow) throw new Error('Workflow not found');
  if (!workflow.enabled) throw new ConflictError('Enable the workflow before running a batch');
  if (workflow.project_id !== input.projectId)
    throw new Error('The workflow works in another project; pick its project');
  if (input.filter.goalId) {
    if (input.rolling)
      throw new Error(
        'A goal batch already takes new tasks and ends with its goal; turn rolling off',
      );
    await assertGoalRuns(tx, input.filter.goalId, input.projectId);
  }
}

// shortcut: filters the board's tasks in memory; fine for one user's board, move to SQL past ~10k tasks.
async function matchingTasks(tx: TransactionSql, input: Input) {
  const tasks = await tx<Task[]>`SELECT t.id, t.title, t.external_id AS "externalId", t.status,
      t.labels, t.milestone, t.priority, t.goal_id AS "goalId",
      -- #100: a stopped (cancelled) instance never finished, so a new batch may try the task again.
      EXISTS (SELECT 1 FROM workflow_instances i WHERE i.workflow_id=${input.workflowId}
        AND i.task_id=t.id AND i.status <> 'cancelled') AS ran,
      EXISTS (SELECT 1 FROM batch_items bi JOIN batches b ON b.id = bi.batch_id
        WHERE bi.task_id=t.id AND b.status IN ('running','paused')
          AND bi.status IN ('pending','waiting','running')) AS "inBatch",
      t.status = 'review' AND EXISTS (SELECT 1 FROM workflows w WHERE w.id=${input.workflowId}
        AND w.single_agent_id IS NOT NULL) AS "awaitsReview"
    FROM tasks t WHERE t.archived_at IS NULL
      ${input.sourceId ? tx`AND t.source_id=${input.sourceId}` : tx``}
    ORDER BY t.created_at`;
  const { milestone, labels = [], numbers, goalId } = input.filter;
  return tasks.filter(
    (t) =>
      (!goalId || t.goalId === goalId) &&
      (milestone === undefined || t.milestone === milestone) &&
      labels.every((l) => t.labels.includes(l)) &&
      (!numbers || numbers.map(String).includes(t.externalId ?? '')),
  );
}

const skipReason = (t: Task, exclude: string[]) =>
  t.status === 'done'
    ? 'done'
    : t.awaitsReview
      ? 'in_review'
      : t.labels.some((l) => exclude.includes(l))
        ? 'excluded'
        : t.inBatch
          ? 'in_batch'
          : t.ran
            ? 'already_ran'
            : null;

type Selection = Pick<Input, 'sourceId' | 'workflowId' | 'filter'> & { excludeLabels: string[] };

/** #106: the hold labels setting; a missing or unreadable value holds nothing back. */
async function holdLabels(tx: TransactionSql) {
  const [row] = await tx`SELECT value FROM settings WHERE key=${BATCH_HOLD_LABELS_KEY}`;
  return holdLabelsSchema.catch([]).parse(row?.value ?? []);
}

/**
 * The source's matching tasks that a batch would run, in dependency order, and the ones it skips
 * with why. `known` = tasks to leave out entirely (already items of the batch being refilled).
 */
async function selectTasks(tx: TransactionSql, input: Selection, known = new Set<string>()) {
  const tasks = (await matchingTasks(tx, input as Input)).filter((t) => !known.has(t.id));
  const skipped = tasks.flatMap((t) => {
    const reason = skipReason(t, input.excludeLabels);
    return reason ? [{ id: t.id, reason }] : [];
  });
  const queued = tasks.filter((t) => !skipped.some((x) => x.id === t.id));
  if (!queued.length) return { tasks, skipped, order: [] as string[], parallelism: 0 };
  const deps = await tx<{ taskId: string; on: string }[]>`
    SELECT task_id AS "taskId", depends_on_task_id AS "on" FROM task_dependencies
    WHERE task_id IN ${tx(queued.map((t) => t.id))} AND depends_on_task_id IS NOT NULL`;
  const ordered = orderBatch(
    queued.map((t) => ({
      taskId: t.id,
      number: /^\d+$/.test(t.externalId ?? '') ? Number(t.externalId) : null,
      priority: t.priority,
      dependsOn: deps.filter((d) => d.taskId === t.id).map((d) => d.on),
    })),
  );
  if ('cycle' in ordered) return { tasks, skipped, cycle: ordered.cycle };
  return { tasks, skipped, order: ordered.order, parallelism: ordered.parallelism };
}

/**
 * Creates a draft batch from the source's imported tasks: skips excluded, done, busy and
 * already-run tasks, orders the rest by dependencies, then priority, and refuses a cycle. `start` starts it.
 * A rolling batch (#65) may start empty: it waits for matching tasks.
 */
export async function createBatch(raw: unknown, startedBy: Starter = null) {
  const parsed = batchCreateSchema.parse(raw);
  const { id, parallelism } = await sql.begin(async (tx) => {
    const { agentId, ...input } = parsed;
    const workflowId =
      input.workflowId ?? (await singleAgentWorkflow(tx, input.projectId, agentId!));
    return createBatchIn(tx, { ...input, workflowId });
  });
  const batch = parsed.start ? await moveBatch(id, 'start', startedBy) : await getBatch(id);
  return { ...batch, parallelism };
}

/** The tasks a batch would run now, in order, and the ones it would skip; writes nothing (#156). */
export async function previewBatch(parsed: Input) {
  return sql.begin(async (tx) => {
    const { picked } = await pickTasks(tx, parsed);
    const title = (id: string) => picked.tasks.find((t) => t.id === id)!.title;
    return {
      tasks: picked.order.map((id) => ({ id, title: title(id) })),
      skipped: picked.skipped.map((x) => ({ ...x, title: title(x.id) })),
    };
  });
}

/** Checks the batch's references and selects its tasks; refuses a cycle and an empty selection. */
async function pickTasks(tx: TransactionSql, parsed: Input) {
  const input = { ...parsed, excludeLabels: parsed.excludeLabels ?? (await holdLabels(tx)) };
  await assertReferences(tx, input);
  const picked = await selectTasks(tx, input);
  if ('cycle' in picked) {
    const title = (id: string) => picked.tasks.find((t) => t.id === id)!.title;
    throw new Error(
      `Dependency cycle: ${[...picked.cycle!, picked.cycle![0]].map(title).join(' → ')}`,
    );
  }
  if (input.maxTasks) picked.order = picked.order.slice(0, input.maxTasks);
  if (!picked.order.length && !input.rolling)
    throw new Error(
      input.filter.goalId
        ? 'No task of this goal can run: each is done, waiting for review, held back, in another batch or already ran this workflow'
        : input.sourceId
          ? 'No open task of this source matches the filter'
          : 'No open task matches the filter',
    );
  return { input, picked };
}

/** `createBatch()` inside the caller's transaction (#156); always a draft, `start` is the caller's. */
export async function createBatchIn(tx: TransactionSql, parsed: Input) {
  await lockWorkflows(tx);
  const { input, picked } = await pickTasks(tx, parsed);
  const [batch] = await tx`INSERT INTO batches(name,source_id,filter,project_id,workflow_id,
        max_parallel,max_escalations,exclude_labels,rolling,max_tasks)
      VALUES(${input.name},${input.sourceId},${tx.json(input.filter)},${input.projectId},
        ${input.workflowId},${input.maxParallel},${input.maxEscalations},${input.excludeLabels},
        ${input.rolling},${input.maxTasks})
      RETURNING id`;
  const rows = [
    ...picked.order.map((taskId) => ({ taskId, status: 'pending', reason: null })),
    ...picked.skipped.map((x) => ({ taskId: x.id, status: 'skipped', reason: x.reason })),
  ].map((x, position) => ({ batch_id: batch.id, task_id: x.taskId, position, ...x }));
  if (rows.length)
    await tx`INSERT INTO batch_items ${tx(rows, 'batch_id', 'task_id', 'position', 'status', 'reason')}`;
  return {
    id: batch.id as string,
    parallelism: Math.min(picked.parallelism, input.maxParallel),
  };
}

/** The items a batch has taken: every one it did not skip (#93). */
export const taken = (items: { status: string }[]) =>
  items.filter((x) => x.status !== 'skipped').length;

/** Skipped items that may still join a rolling batch once the reason is gone (#65). */
const rejoinable = ['excluded', 'in_batch', 'in_review'];

/**
 * #65: appends the tasks that match a rolling (or, #154, a goal) batch now and are not items yet (or were skipped
 * only for a label, another batch or a review), in dependency order after the last position. Tasks it would
 * skip are left out, so no rows pile up; a dependency cycle among them joins as `skipped` `cycle`.
 * Runs inside advanceBatch's transaction, under the workflows lock and the batch row lock.
 */
export async function refillBatch(
  tx: TransactionSql,
  batch: {
    id: string;
    source_id: string | null;
    workflow_id: string;
    filter: unknown;
    exclude_labels: string[];
    max_tasks: number | null;
  },
) {
  const items = await tx<{ taskId: string; status: string; reason: string | null }[]>`
    SELECT task_id AS "taskId", status, reason FROM batch_items WHERE batch_id=${batch.id}`;
  // #93: a batch with a task limit takes no more once it has that many.
  const room = batch.max_tasks ? batch.max_tasks - taken(items) : Infinity;
  if (room <= 0) return 0;
  const known = new Set(
    items
      .filter((x) => !(x.status === 'skipped' && rejoinable.includes(x.reason ?? '')))
      .map((x) => x.taskId),
  );
  const picked = await selectTasks(
    tx,
    {
      sourceId: batch.source_id,
      workflowId: batch.workflow_id,
      filter: batchFilterSchema.parse(batch.filter),
      excludeLabels: batch.exclude_labels,
    },
    known,
  );
  const joining =
    'cycle' in picked
      ? picked.cycle!.map((taskId) => ({ taskId, status: 'skipped', reason: 'cycle' }))
      : picked.order.slice(0, room).map((taskId) => ({ taskId, status: 'pending', reason: null }));
  if (!joining.length) return 0;
  const [{ last }] =
    await tx`SELECT coalesce(max(position), -1)::int AS last FROM batch_items WHERE batch_id=${batch.id}`;
  const rows = joining.map((x, i) => ({
    batch_id: batch.id,
    task_id: x.taskId,
    position: last + 1 + i,
    status: x.status,
    reason: x.reason,
  }));
  await tx`INSERT INTO batch_items ${tx(rows, 'batch_id', 'task_id', 'position', 'status', 'reason')}
    ON CONFLICT (batch_id, task_id) DO UPDATE SET position=excluded.position,
      status=excluded.status, reason=excluded.reason, updated_at=now()`;
  return rows.filter((x) => x.status === 'pending').length;
}

export async function getBatch(id: string) {
  const [batch] = await sql`SELECT * FROM batches WHERE id=${id}`;
  if (!batch) throw new NotFoundError('Batch not found');
  const items = await sql`SELECT bi.task_id AS "taskId", bi.position, bi.status, bi.reason,
      bi.instance_id AS "instanceId", t.title, t.priority, t.external_id AS "externalId",
      t.external_url AS url
    FROM batch_items bi JOIN tasks t ON t.id = bi.task_id
    WHERE bi.batch_id=${id} ORDER BY bi.position`;
  const counts: Record<string, number> = {};
  for (const item of items) counts[item.status] = (counts[item.status] ?? 0) + 1;
  return { ...batch, items, counts };
}

export async function listBatches() {
  const rows = await sql`SELECT id FROM batches ORDER BY created_at DESC LIMIT 50`;
  return Promise.all(rows.map((r) => getBatch(r.id)));
}

/**
 * Deletes an ended (done or cancelled) batch and its item list. Its tasks, workflow instances
 * and runs stay; only the batch record goes. An open batch must be cancelled first.
 */
export async function deleteBatch(id: string) {
  const [gone] = await sql`DELETE FROM batches WHERE id=${id} AND status IN ('done','cancelled')
    RETURNING id`;
  if (gone) return;
  const [batch] = await sql`SELECT status FROM batches WHERE id=${id}`;
  if (!batch) throw new NotFoundError('Batch not found');
  throw new ConflictError(`A ${batch.status} batch cannot be deleted; cancel it first`);
}

/** Deletes every ended batch (the "past batches" list); returns how many went. */
export async function deleteEndedBatches() {
  const gone = await sql`DELETE FROM batches WHERE status IN ('done','cancelled') RETURNING id`;
  return gone.length;
}

/** Answers the batch's open inbox item, if any: Resume allows it, Cancel denies it. */
async function settleInbox(tx: TransactionSql, batchId: string, decision: 'allow' | 'deny') {
  const answered = await tx`UPDATE approvals SET decision=${decision}, resolved_at=now()
    WHERE decision IS NULL AND request->>'kind'='batch' AND request->>'batchId'=${batchId}
    RETURNING id, run_id, request->>'title' AS title`;
  for (const a of answered) {
    const data = { approvalId: a.id, kind: 'batch', decision, title: a.title };
    await tx`INSERT INTO events(id,run_id,source_id,sequence,type,data)
      VALUES(${randomUUID()},${a.run_id},${'approval:' + a.id},0,'approval_resolved',${tx.json(data)})
      ON CONFLICT DO NOTHING`;
  }
}

export type BatchAction = 'start' | 'pause' | 'resume' | 'cancel';
const moves: Record<BatchAction, { from: string[]; to: string }> = {
  start: { from: ['draft'], to: 'running' },
  pause: { from: ['running'], to: 'paused' },
  resume: { from: ['paused'], to: 'running' },
  cancel: { from: ['draft', 'running', 'paused'], to: 'cancelled' },
};

async function applyMove(tx: TransactionSql, id: string, action: BatchAction, by: Starter) {
  if (action === 'start') {
    const [batch] = await tx`UPDATE batches SET status='running', started_at=now(), started_by=${by}
      WHERE id=${id}
      RETURNING project_id, filter`;
    const { goalId } = batchFilterSchema.parse(batch.filter);
    if (goalId) {
      // #154: the goal may have changed since the preview; a goal without a project gets this one.
      await assertGoalRuns(tx, goalId, batch.project_id);
      await tx`UPDATE goals SET project_id=${batch.project_id} WHERE id=${goalId}`;
    }
    // A task another open batch took since the preview stays with that batch.
    await tx`UPDATE batch_items bi SET status='skipped', reason='in_batch', updated_at=now()
      WHERE bi.batch_id=${id} AND bi.status='pending' AND EXISTS (SELECT 1 FROM batch_items o
        JOIN batches b ON b.id = o.batch_id WHERE o.task_id = bi.task_id AND o.batch_id <> ${id}
        AND b.status IN ('running','paused') AND o.status IN ('pending','waiting','running'))`;
    return batchEvent(tx, id, 'batch_started', 'started');
  }
  if (action === 'pause') {
    await tx`UPDATE batches SET status='paused', pause_reason='user' WHERE id=${id}`;
    return batchEvent(tx, id, 'batch_paused', `paused:${randomUUID()}`, { reason: 'user' });
  }
  if (action === 'resume') {
    await tx`UPDATE batches SET status='running', pause_reason=NULL, escalations=0,
      started_by=coalesce(${by}, started_by) WHERE id=${id}`;
    return settleInbox(tx, id, 'allow');
  }
  // Running instances finish; the kill switch stops them.
  await tx`UPDATE batches SET status='cancelled', pause_reason=NULL, ended_at=now() WHERE id=${id}`;
  await tx`UPDATE batch_items SET status='skipped', reason='cancelled', updated_at=now()
    WHERE batch_id=${id} AND status='pending'`;
  await settleInbox(tx, id, 'deny');
}

/** Start, pause, resume or cancel. Repeating the move is a no-op; a start or resume advances at once. */
export async function moveBatch(id: string, action: BatchAction, startedBy: Starter = null) {
  await sql.begin((tx) => moveBatchIn(tx, id, action, startedBy));
  if (moves[action].to === 'running') await advanceBatch(id);
  return getBatch(id);
}

/** `moveBatch()` inside the caller's transaction (#156); after a start the caller advances it. */
export async function moveBatchIn(
  tx: TransactionSql,
  id: string,
  action: BatchAction,
  startedBy: Starter = null,
) {
  const { from, to } = moves[action];
  await lockWorkflows(tx);
  const [batch] = await tx`SELECT status FROM batches WHERE id=${id} FOR UPDATE`;
  if (!batch) throw new NotFoundError('Batch not found');
  if (batch.status === to) return;
  if (!from.includes(batch.status))
    throw new ConflictError(`A ${batch.status} batch cannot ${action}`);
  await applyMove(tx, id, action, startedBy);
}

/** A `batch` inbox item: allow resumes the paused batch, deny cancels it. */
export async function resolveBatchApproval(id: string, decision: 'allow' | 'deny') {
  const [row] = await sql`SELECT request, decision FROM approvals WHERE id=${id}`;
  if (!row) throw new NotFoundError('Approval not found');
  if (row.decision) {
    if (row.decision !== decision) throw new Error('Approval already resolved');
    return;
  }
  const { batchId } = batchApprovalSchema.parse(row.request);
  await moveBatch(batchId, decision === 'allow' ? 'resume' : 'cancel');
}
