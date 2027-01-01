import type { TransactionSql, Sql } from 'postgres';
import {
  feedbackSummary,
  isChecksPending,
  nextStep,
  owesReport,
  reportLine,
  reviewTitle,
  testsGateFailure,
  transitionSchema,
  verdictOfOutcome,
  type KillSwitch,
  type Transition,
} from '@crewfloor/shared';
import { db, sql } from './db.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';
import type { Starter } from './own-sign-in.js';
import { recordedHandoff, stepReport } from './run-result.js';
import { holdForDeliverables } from './deliverable-hold.js';
import { mergeFeedback } from './merge-feedback.js';
import { waitForChecks } from './workflow-merge.js';
import { runTests } from './platform.js';
import {
  blockedNote,
  errorText,
  escalate,
  loadKillSwitch,
  lockWorkflows,
  messageForStep,
  nudgeRun,
  setTaskStatus,
  startGuarded,
  startStep,
  waitForLimit,
} from './workflow-steps.js';
import { commentReview } from './workflow-comment.js';
import { finishedGroups, groupRunIds, joinGroup } from './workflow-parallel.js';

/**
 * Tasks a workflow's trigger would start: in its status (and source), never run by it, no open
 * workflow, and no live run of its own (#136): a run sets its task in_progress, and a task someone
 * already started directly must not get a second workflow for that, nor one whose plan waits (#188).
 * A status only guessed from an unmapped tracker state ("In Testing") starts nothing (#219).
 */
const triggerMatch = (q: Sql | TransactionSql) => q`
  w.trigger IS NOT NULL AND t.status = w.trigger->>'status' AND t.archived_at IS NULL
  AND t.status IS DISTINCT FROM t.inferred_status
  AND (w.trigger->>'sourceId' IS NULL OR t.source_id = (w.trigger->>'sourceId')::uuid)
  AND NOT EXISTS (SELECT 1 FROM workflow_instances i WHERE i.workflow_id = w.id AND i.task_id = t.id)
  AND NOT EXISTS (SELECT 1 FROM workflow_instances i WHERE i.task_id = t.id
    AND i.status IN ('running','waiting','escalated'))
  AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.task_id = t.id
    AND (r.status IN ('queued','dispatching','running','waiting_approval')
      OR EXISTS (SELECT 1 FROM approvals a WHERE a.run_id = r.id AND a.decision IS NULL
        AND a.request->>'kind' = 'plan')))`;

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
  startedBy: Starter,
  id: string | null = null,
) {
  const [row] = await tx<
    { id: string }[]
  >`INSERT INTO workflow_instances(id,workflow_id,task_id,started_by,current_step_id,status)
    SELECT coalesce(${id}::uuid, gen_random_uuid()), ${workflowId}, ${taskId}, ${startedBy}::uuid, id, 'running'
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
  maxDepth: number | null;
  status: 'completed' | 'failed' | 'cancelled' | 'interrupted';
  reason: string | null;
  error: string | null;
  worktree: string | null;
  limitedUntil: Date | null;
  unattended: boolean;
  singleAgent: boolean;
};

/**
 * Running instances whose step run ended, at least 10 s ago: the runner releases the folder lock
 * only after it reports the terminal status, so an immediate next launch could hit that lock.
 */
const finishedSteps = (tx: TransactionSql) => tx<Finished[]>`
  SELECT i.id, i.workflow_id AS "workflowId", i.task_id AS "taskId",
    i.current_step_id AS "currentStepId", r.id AS "runId", i.loops, i.depth,
    w.loop_limit AS "loopLimit", w.max_depth AS "maxDepth", r.status, r.reason, r.error, r.worktree,
    r.limited_until AS "limitedUntil", w.unattended,
    w.single_agent_id IS NOT NULL AS "singleAgent"
  FROM workflow_instances i JOIN workflows w ON w.id = i.workflow_id
  JOIN runs r ON r.id = i.current_run_id
  JOIN workflow_steps s ON s.id = i.current_step_id
  -- #139: a parallel step goes on when all its branches have ended (finishedGroups).
  WHERE i.status = 'running' AND s.target_kind <> 'parallel' AND r.status IN ('completed','failed','cancelled','interrupted')
    AND r.updated_at <= now() - interval '10 seconds'
    AND NOT EXISTS (SELECT 1 FROM handoffs h WHERE h.from_run_id = r.id)
  ORDER BY r.updated_at LIMIT 50`;

/** Moves one instance on from its finished step run; failures wait for a human, never a replay. */
async function advance(tx: TransactionSql, f: Finished, killSwitch: KillSwitch) {
  const rows =
    await tx`SELECT id, name, target_kind, transition FROM workflow_steps WHERE workflow_id=${f.workflowId} ORDER BY position`;
  const steps = rows.map((x) => ({
    id: x.id as string,
    name: x.name as string,
    targetKind: x.target_kind as string,
    transition: transitionSchema.parse(x.transition),
  }));
  const current = steps.find((x) => x.id === f.currentStepId)?.transition ?? null;
  // OpenRouter steps have no worktree; the first one a step reports is shared by later steps.
  if (f.worktree)
    await tx`UPDATE workflow_instances SET worktree=${f.worktree} WHERE id=${f.id} AND worktree IS NULL`;
  // #224: a person's message goes first; the step moves on from the answer to it.
  const message = f.status === 'completed' ? await messageForStep(tx, f, current) : null;
  if (message) return setStepRun(tx, f.id, message);
  // #106: structured output, then the platform `handoff` tool, then a status line in the answer.
  const handoff = await recordedHandoff(db, f.runId);
  let report = f.status === 'completed' ? await stepReport(db, f.runId, current) : null;
  // #10: the run's reported tests, read only by a step that requires them.
  const tests = current?.require_tests ? await runTests(f.runId) : [];
  const gate =
    current?.require_tests && report?.status === 'success'
      ? testsGateFailure(current.require_tests, tests)
      : null;
  // A success that misses the tests gate is stored as failed, with the reason the next step reads.
  if (report && gate)
    report = { ...report, status: 'failed', warnings: [...report.warnings, gate] };
  const outcome = report?.status ?? null;
  // Kept before the switch so an escalating report (loop limit, max depth) is stored too (#59).
  if (report)
    await tx`UPDATE runs SET outcome=${outcome}, report=${tx.json(report)},
      verdict=${verdictOfOutcome(outcome)} WHERE id=${f.runId}`;
  // #178: a merge that stopped because the pull request itself needs work.
  const work = f.status === 'failed' ? await mergeFeedback(db, f.runId) : null;
  const next = nextStep(f, steps, {
    status: f.status,
    reason: f.reason,
    outcome,
    handoff,
    tests,
    needsWork: work && feedbackSummary(work),
    sentBack: work?.sentBack,
  });
  // #66: a merge that stopped only because checks are still running waits and tries again.
  if (f.status === 'failed' && isChecksPending(f.error)) return waitForChecks(tx, f.id, f.error!);
  // #100: a provider plan limit is not a failure of the step: it runs again after the reset,
  // without a card and without counting a loop.
  if (f.status === 'failed' && f.reason === 'provider_limit')
    return waitForLimit(tx, f.id, f.limitedUntil);
  // In an unattended workflow, a step that owes a report and ended without one (often a
  // question nobody can answer) is asked to finish in the same session before anyone is bothered.
  if (f.unattended && f.status === 'completed' && !report && !handoff && current)
    if (owesReport(current) && (await nudgeStep(tx, f, current))) return;
  if (outcome) await commentReview(tx, f, steps, outcome, [{ runId: f.runId, report }]);
  // #159: before the instance moves, so the step can still be continued with changes.
  if (await holdForDeliverables(tx, f.id, f.currentStepId, current, next, outcome)) return;
  switch (next.kind) {
    case 'step':
    case 'escalate':
      await tx`UPDATE workflow_instances SET current_step_id=${next.stepId},
        loops=${tx.json(next.loops)}, depth=${next.depth}, updated_at=now() WHERE id=${f.id}`;
      return next.kind === 'step'
        ? startGuarded(tx, f.id, killSwitch, reviewTitle(current, report, steps, next.stepId))
        : escalate(
            tx,
            f.id,
            'escalated',
            next.reason,
            blockedNote(next.reason, report, next.error),
          );
    case 'wait':
      return escalate(tx, f.id, 'waiting', next.reason, f.error && errorText(f.error));
    case 'cancel':
      await tx`UPDATE workflow_instances SET status='cancelled', updated_at=now() WHERE id=${f.id}`;
      return;
    case 'end':
      await tx`INSERT INTO handoffs(instance_id,from_run_id,reason) VALUES(${f.id},${f.runId},'end')`;
      await tx`UPDATE workflow_instances SET status='done', reason=NULL, updated_at=now() WHERE id=${f.id}`;
      // #222: without a review step, a person looks at the work before it counts as done.
      return setTaskStatus(tx, f.taskId, f.singleAgent ? 'review' : 'done');
  }
}

/**
 * Continues the step's own session (same worktree, same agent) with a prompt that asks for the
 * missing report, at most MAX_NUDGES times per step run chain. False when the run has no session
 * to continue (OpenRouter) or the nudges are used up: the step then escalates as before.
 */
async function nudgeStep(tx: TransactionSql, f: Finished, transition: Transition) {
  const created = await nudgeRun(tx, f.id, f.runId, f.currentStepId, transition);
  if (!created) return false;
  await setStepRun(tx, f.id, created);
  return true;
}
const setStepRun = async (tx: TransactionSql, instanceId: string, runId: string) => {
  await tx`UPDATE workflow_instances SET current_run_id=${runId}, updated_at=now() WHERE id=${instanceId}`;
};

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
    const due = await tx<{ workflowId: string; taskId: string; startedBy: Starter }[]>`
      SELECT w.id AS "workflowId", t.id AS "taskId", w.switched_on_by AS "startedBy" FROM workflows w JOIN tasks t ON ${triggerMatch(tx)}
      WHERE w.enabled ORDER BY t.created_at, w.created_at LIMIT 50`;
    for (const { workflowId, taskId, startedBy } of due) {
      const id = await createInstance(tx, workflowId, taskId, startedBy);
      if (id) await startGuarded(tx, id, killSwitch);
    }
    for (const finished of await finishedSteps(tx)) {
      try {
        await tx.savepoint((sp) => advance(sp, finished, killSwitch));
      } catch (e) {
        await escalate(tx, finished.id, 'escalated', 'step_failed', errorText(e));
      }
    }
    for (const group of await finishedGroups(tx)) {
      try {
        await tx.savepoint((sp) => joinGroup(sp, group, killSwitch));
      } catch (e) {
        await escalate(tx, group.id, 'escalated', 'step_failed', errorText(e));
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
 * runs to cancel after commit, the current one first (cancelRun locks a run in its own
 * transaction; #139: a parallel step has one per branch); repeating is a no-op.
 */
export async function cancelInstance(workflowId: string, instanceId: string) {
  return sql.begin(async (tx) => {
    await lockWorkflows(tx);
    const [inst] = await tx`SELECT status, current_run_id AS "runId" FROM workflow_instances
      WHERE id=${instanceId} AND workflow_id=${workflowId} FOR UPDATE`;
    if (!inst) throw new NotFoundError('Workflow instance not found');
    if (inst.status === 'cancelled') return [];
    if (!['running', 'waiting', 'escalated'].includes(inst.status))
      throw new ConflictError(`The instance is already ${inst.status}`);
    await tx`UPDATE workflow_instances SET status='cancelled', updated_at=now() WHERE id=${instanceId}`;
    if (!inst.runId) return [];
    const runs = await groupRunIds(tx, inst.runId);
    await tx`UPDATE approvals SET decision='deny', resolved_at=now()
      WHERE run_id IN ${tx(runs)} AND decision IS NULL`;
    return runs;
  });
}

/** Starts a workflow on a task inside the caller's transaction (workflow lock held by the caller). */
export async function startInstanceIn(
  tx: TransactionSql,
  workflowId: string,
  taskId: string,
  startedBy: Starter = null,
  instanceId: string | null = null,
) {
  const [workflow] = await tx`SELECT enabled FROM workflows WHERE id=${workflowId}`;
  if (!workflow) throw new NotFoundError('Workflow not found');
  if (!workflow.enabled) throw new ConflictError('Enable the workflow before starting it');
  const [task] = await tx`SELECT id, archived_at FROM tasks WHERE id=${taskId}`;
  if (!task) throw new NotFoundError('Task not found');
  if (task.archived_at) throw new ConflictError('This task is archived; restore it first');
  const id = await createInstance(tx, workflowId, taskId, startedBy, instanceId);
  if (!id)
    throw new ConflictError('This task is already in an open workflow; wait for it or cancel it');
  await startStep(tx, id, await loadKillSwitch(tx));
  const [row] = await tx`SELECT id, status, reason, current_run_id AS "currentRunId"
    FROM workflow_instances WHERE id=${id}`;
  return row;
}

/** Manual start (API, #133): same path as the trigger, but an error refuses the start instead. */
export async function startInstance(workflowId: string, taskId: string, startedBy: Starter = null) {
  return sql.begin(async (tx) => {
    await lockWorkflows(tx);
    return startInstanceIn(tx, workflowId, taskId, startedBy);
  });
}

/** Why an instance may be stopped on a run that a continuation of that run can answer. */
export const CONTINUABLE_REASONS = [
  'step_failed',
  'interrupted',
  'agent_declined',
  'agent_blocked',
  'tests_gate',
  'deliverables',
];

type Continued = {
  instanceId: string;
  stepId: string;
  // #106: the report line the continuation must end with; null when the step owes none.
  reportLine: string | null;
  unattended: boolean;
};

/**
 * The workflow a run-page "Continue" rejoins: the instance stopped on this very run (a failed or
 * escalated step, or a step that ended without its report). Null for any other run.
 */
export async function workflowToContinue(runId: string): Promise<Continued | null> {
  const [row] = await sql`SELECT i.id, i.current_step_id AS "stepId", s.transition, w.unattended
    FROM workflow_instances i JOIN workflows w ON w.id = i.workflow_id
    JOIN workflow_steps s ON s.id = i.current_step_id
    JOIN runs r ON r.id = i.current_run_id AND r.input->>'stepId' = i.current_step_id::text
    WHERE i.current_run_id = ${runId} AND i.status IN ('waiting','escalated')
      AND i.reason IN ${sql(CONTINUABLE_REASONS)}`;
  if (!row) return null;
  const transition = transitionSchema.parse(row.transition);
  const line = owesReport(transition) ? reportLine(transition) : null;
  return { instanceId: row.id, stepId: row.stepId, reportLine: line, unattended: row.unattended };
}

/**
 * Makes the continuation the step's run, so its answer moves the workflow on like any step run.
 * Its inbox card is answered by the continue. False when the workflow moved on meanwhile.
 */
export async function continueInWorkflow(parentRunId: string, runId: string, to: Continued) {
  return sql.begin(async (tx) => {
    await lockWorkflows(tx);
    const [inst] = await tx`SELECT id FROM workflow_instances WHERE id=${to.instanceId}
      AND current_run_id=${parentRunId} AND current_step_id=${to.stepId}
      AND status IN ('waiting','escalated') FOR UPDATE`;
    if (!inst) return false;
    await tx`UPDATE approvals SET decision='allow', resolved_at=now()
      WHERE run_id=${parentRunId} AND decision IS NULL AND request->>'kind'='workflow'`;
    await tx`INSERT INTO handoffs(instance_id,from_run_id,to_step_id,to_run_id,reason)
      VALUES(${inst.id},${parentRunId},${to.stepId},${runId},'continue') ON CONFLICT DO NOTHING`;
    // #139: a branch run's continuation becomes that branch's run.
    await tx`UPDATE workflow_branch_runs SET run_id=${runId} WHERE run_id=${parentRunId}`;
    await tx`UPDATE workflow_instances SET status='running', reason=NULL, error=NULL,
      current_run_id=${runId}, updated_at=now() WHERE id=${inst.id}`;
    return true;
  });
}
