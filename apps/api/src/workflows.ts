import type { TransactionSql, Sql } from 'postgres';
import {
  isChecksPending,
  nextStep,
  parseVerdict,
  transitionSchema,
  type KillSwitch,
} from '@crewfloor/shared';
import { db, sql } from './db.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';
import { finalAnswer, recordedHandoff } from './run-result.js';
import { waitForChecks } from './workflow-merge.js';
import { FALLBACK_WAIT_MS } from './provider-limits.js';
import {
  errorText,
  escalate,
  loadKillSwitch,
  lockWorkflows,
  setTaskStatus,
  startGuarded,
  startStep,
} from './workflow-steps.js';

/** Tasks a workflow's trigger would start: in its status (and source), never run by it, no open workflow. */
const triggerMatch = (q: Sql | TransactionSql) => q`
  w.trigger IS NOT NULL AND t.status = w.trigger->>'status' AND t.archived_at IS NULL
  AND (w.trigger->>'sourceId' IS NULL OR t.source_id = (w.trigger->>'sourceId')::uuid)
  AND NOT EXISTS (SELECT 1 FROM workflow_instances i WHERE i.workflow_id = w.id AND i.task_id = t.id)
  AND NOT EXISTS (SELECT 1 FROM workflow_instances i WHERE i.task_id = t.id
    AND i.status IN ('running','waiting','escalated'))`;

export async function countMatching(workflowId: string) {
  const [row] =
    await sql`SELECT count(*)::int AS n FROM workflows w JOIN tasks t ON ${triggerMatch(sql)}
    WHERE w.id = ${workflowId}`;
  return row.n as number;
}

/** The one-open-per-task index makes a second open instance for the task a no-op (undefined). */
export async function createInstance(
  tx: TransactionSql,
  workflowId: string,
  taskId: string,
  id: string | null = null,
) {
  const [row] = await tx<
    { id: string }[]
  >`INSERT INTO workflow_instances(id,workflow_id,task_id,current_step_id,status)
    SELECT coalesce(${id}::uuid, gen_random_uuid()), ${workflowId}, ${taskId}, id, 'running'
    FROM workflow_steps
    WHERE workflow_id = ${workflowId} ORDER BY position LIMIT 1
    ON CONFLICT DO NOTHING RETURNING id`;
  return row?.id;
}

type Finished = {
  id: string;
  workflowId: string;
  taskId: string;
  currentStepId: string;
  runId: string;
  loops: Record<string, number>;
  depth: number;
  loopLimit: number;
  maxDepth: number;
  status: 'completed' | 'failed' | 'cancelled' | 'interrupted';
  reason: string | null;
  error: string | null;
  worktree: string | null;
  limitedUntil: Date | null;
};

/**
 * Running instances whose step run ended, at least 10 s ago: the runner releases the folder lock
 * only after it reports the terminal status, so an immediate next launch could hit that lock.
 */
const finishedSteps = (tx: TransactionSql) => tx<Finished[]>`
  SELECT i.id, i.workflow_id AS "workflowId", i.task_id AS "taskId",
    i.current_step_id AS "currentStepId", r.id AS "runId", i.loops, i.depth,
    w.loop_limit AS "loopLimit", w.max_depth AS "maxDepth", r.status, r.reason, r.error, r.worktree,
    r.limited_until AS "limitedUntil"
  FROM workflow_instances i JOIN workflows w ON w.id = i.workflow_id
  JOIN runs r ON r.id = i.current_run_id
  WHERE i.status = 'running' AND r.status IN ('completed','failed','cancelled','interrupted')
    AND r.updated_at <= now() - interval '10 seconds'
    AND NOT EXISTS (SELECT 1 FROM handoffs h WHERE h.from_run_id = r.id)
  ORDER BY r.updated_at LIMIT 50`;

/** Moves one instance on from its finished step run; failures wait for a human, never a replay. */
async function advance(tx: TransactionSql, f: Finished, killSwitch: KillSwitch) {
  const rows =
    await tx`SELECT id, name, transition FROM workflow_steps WHERE workflow_id=${f.workflowId}`;
  const steps = rows.map((x) => ({
    id: x.id as string,
    name: x.name as string,
    transition: transitionSchema.parse(x.transition),
  }));
  // A verdict given through the platform `handoff` tool wins over a VERDICT line in the answer.
  const handoff = await recordedHandoff(db, f.runId);
  const verdict =
    f.status === 'completed'
      ? (handoff?.verdict ?? parseVerdict(await finalAnswer(db, f.runId)))
      : null;
  // Kept before the switch so an escalating verdict (loop limit, max depth) is stored too (#59).
  if (verdict) await tx`UPDATE runs SET verdict=${verdict} WHERE id=${f.runId}`;
  const next = nextStep(f, steps, { status: f.status, reason: f.reason, verdict, handoff });
  // OpenRouter steps have no worktree; the first one a step reports is shared by later steps.
  if (f.worktree)
    await tx`UPDATE workflow_instances SET worktree=${f.worktree} WHERE id=${f.id} AND worktree IS NULL`;
  // #66: a merge that stopped only because checks are still running waits and tries again.
  if (f.status === 'failed' && isChecksPending(f.error)) return waitForChecks(tx, f.id, f.error!);
  // #100: a provider plan limit is not a failure of the step: it runs again after the reset,
  // without a card and without counting a loop.
  if (f.status === 'failed' && f.reason === 'provider_limit')
    return waitForLimit(tx, f.id, f.limitedUntil);
  switch (next.kind) {
    case 'step':
    case 'escalate':
      await tx`UPDATE workflow_instances SET current_step_id=${next.stepId},
        loops=${tx.json(next.loops)}, depth=${next.depth}, updated_at=now() WHERE id=${f.id}`;
      return next.kind === 'step'
        ? startGuarded(tx, f.id, killSwitch)
        : escalate(tx, f.id, 'escalated', next.reason, next.error ?? null);
    case 'wait':
      return escalate(tx, f.id, 'waiting', next.reason, f.error && errorText(f.error));
    case 'cancel':
      await tx`UPDATE workflow_instances SET status='cancelled', updated_at=now() WHERE id=${f.id}`;
      return;
    case 'end':
      await tx`INSERT INTO handoffs(instance_id,from_run_id,reason) VALUES(${f.id},${f.runId},'end')`;
      await tx`UPDATE workflow_instances SET status='done', reason=NULL, updated_at=now() WHERE id=${f.id}`;
      return setTaskStatus(tx, f.taskId, 'done');
  }
}

/** #100: the step waits for the provider limit to reset; the tick starts it again then. */
async function waitForLimit(tx: TransactionSql, instanceId: string, until: Date | null) {
  const at = until ?? new Date(Date.now() + FALLBACK_WAIT_MS);
  await tx`UPDATE workflow_instances SET status='waiting', reason='provider_limit',
    error=${`Waiting for the provider's usage limit to reset at ${at.toISOString()}`},
    retry_at=${at}, updated_at=now() WHERE id=${instanceId}`;
}

/**
 * Called by the worker's manager tick before dispatch(). Phase 1 starts instances for tasks that
 * match an enabled trigger; phase 2 advances instances whose step run ended; phase 3 retries
 * instances waiting on a busy task, a missing agent, running checks whose retry is due (#66) or
 * dependencies that are now done. Each instance fails on its own.
 */
export async function workflowTick() {
  await sql.begin(async (tx) => {
    await lockWorkflows(tx);
    const killSwitch = await loadKillSwitch(tx);
    const due = await tx<{ workflowId: string; taskId: string }[]>`
      SELECT w.id AS "workflowId", t.id AS "taskId" FROM workflows w JOIN tasks t ON ${triggerMatch(tx)}
      WHERE w.enabled ORDER BY t.created_at, w.created_at LIMIT 50`;
    for (const { workflowId, taskId } of due) {
      const id = await createInstance(tx, workflowId, taskId);
      if (id) await startGuarded(tx, id, killSwitch);
    }
    for (const finished of await finishedSteps(tx)) {
      try {
        await tx.savepoint((sp) => advance(sp, finished, killSwitch));
      } catch (e) {
        await escalate(tx, finished.id, 'escalated', 'step_failed', errorText(e));
      }
    }
    // Dependency waits are picked up only once all are done, so they never crowd out the others.
    const waiting = await tx<{ id: string }[]>`SELECT i.id FROM workflow_instances i
      WHERE i.status='waiting' AND (i.reason IN ('task_busy','no_agent')
        OR i.reason IN ('checks','provider_limit') AND i.retry_at <= now() OR i.reason='dependencies'
        AND NOT EXISTS (SELECT 1 FROM task_dependencies d LEFT JOIN tasks t ON t.id = d.depends_on_task_id
          WHERE d.task_id = i.task_id AND (t.id IS NULL OR t.status <> 'done')))
      ORDER BY i.updated_at LIMIT 50`;
    for (const { id } of waiting) await startGuarded(tx, id, killSwitch);
  });
}

/**
 * Cancels an open instance the way a "Stop workflow" answer does: the instance ends `cancelled`,
 * the task keeps its status, and the inbox items of its current run are denied. Returns the step
 * run to cancel after commit (cancelRun locks the run in its own transaction); repeating is a no-op.
 */
export async function cancelInstance(workflowId: string, instanceId: string) {
  return sql.begin(async (tx) => {
    await lockWorkflows(tx);
    const [inst] = await tx`SELECT status, current_run_id AS "runId" FROM workflow_instances
      WHERE id=${instanceId} AND workflow_id=${workflowId} FOR UPDATE`;
    if (!inst) throw new NotFoundError('Workflow instance not found');
    if (inst.status === 'cancelled') return null;
    if (!['running', 'waiting', 'escalated'].includes(inst.status))
      throw new ConflictError(`The instance is already ${inst.status}`);
    await tx`UPDATE workflow_instances SET status='cancelled', updated_at=now() WHERE id=${instanceId}`;
    if (inst.runId)
      await tx`UPDATE approvals SET decision='deny', resolved_at=now()
        WHERE run_id=${inst.runId} AND decision IS NULL`;
    return inst.runId as string | null;
  });
}

/** Starts a workflow on a task inside the caller's transaction (workflow lock held by the caller). */
export async function startInstanceIn(
  tx: TransactionSql,
  workflowId: string,
  taskId: string,
  instanceId: string | null = null,
) {
  const [workflow] = await tx`SELECT enabled FROM workflows WHERE id=${workflowId}`;
  if (!workflow) throw new NotFoundError('Workflow not found');
  if (!workflow.enabled) throw new ConflictError('Enable the workflow before starting it');
  const [task] = await tx`SELECT id, archived_at FROM tasks WHERE id=${taskId}`;
  if (!task) throw new NotFoundError('Task not found');
  if (task.archived_at) throw new ConflictError('This task is archived; restore it first');
  const id = await createInstance(tx, workflowId, taskId, instanceId);
  if (!id)
    throw new ConflictError('This task is already in an open workflow; wait for it or cancel it');
  await startStep(tx, id, await loadKillSwitch(tx));
  const [row] = await tx`SELECT id, status, reason, current_run_id AS "currentRunId"
    FROM workflow_instances WHERE id=${id}`;
  return row;
}

/** Manual start (API, #133): same path as the trigger, but an error refuses the start instead. */
export async function startInstance(workflowId: string, taskId: string) {
  return sql.begin(async (tx) => {
    await lockWorkflows(tx);
    return startInstanceIn(tx, workflowId, taskId);
  });
}
