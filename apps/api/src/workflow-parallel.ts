import type { TransactionSql } from 'postgres';
import {
  branchSchema,
  joinOutcome,
  launchSchema,
  nextStep,
  owesReport,
  renderStepPrompt,
  reviewTitle,
  transitionSchema,
  UNATTENDED_NOTE,
  verdictOfOutcome,
  type AgentPick,
  type KillSwitch,
  type Outcome,
  type StoredReport,
  type WorkflowBranch,
} from '@crewfloor/shared';
import { db } from './db.js';
import { resolveLaunch } from './launch-agent.js';
import { holdForDeliverables } from './deliverable-hold.js';
import { handoffFor, recordedHandoff, stepReport } from './run-result.js';
import {
  askInbox,
  blockedNote,
  escalate,
  nudgeRun,
  pickAgent,
  recordHandoff,
  setTaskStatus,
  startGuarded,
  wait,
  waitForLimit,
  type Instance,
  type ParallelTask,
} from './workflow-steps.js';
import { commentReview } from './workflow-comment.js';

/** #139: a `parallel` step row as startStep() loads it (step columns plus workflow settings). */
export type ParallelStep = {
  id: string;
  name: string;
  project_id: string;
  transition: unknown;
  branches: unknown;
  approval_before: boolean;
  unattended: boolean;
  max_denials: number;
  permission_review: string;
};

type BranchRow = { branch: string; position: number; runId: string; status: string };

/** The branch runs of the instance's current visit of a step (its hand-off depth), in order. */
const visitRuns = (tx: TransactionSql, instanceId: string, stepId: string, depth: number) =>
  tx<BranchRow[]>`SELECT b.branch, b.position, b.run_id AS "runId", r.status
    FROM workflow_branch_runs b JOIN runs r ON r.id = b.run_id
    WHERE b.instance_id=${instanceId} AND b.step_id=${stepId} AND b.depth=${depth}
    ORDER BY b.position`;

/**
 * Starts a parallel step: one queued run per branch, all at once, each read-only in the step's
 * shared worktree. Starting it again in the same visit (Try again, a provider limit) runs only
 * the branches whose run did not complete; the completed ones keep their result.
 */
export async function startParallel(
  tx: TransactionSql,
  inst: Instance,
  task: ParallelTask,
  step: ParallelStep,
  killSwitch: KillSwitch,
  review: string | null,
): Promise<unknown> {
  const branches = branchSchema.array().parse(step.branches);
  const done = await visitRuns(tx, inst.id, step.id, inst.depth);
  const todo = branches
    .map((branch, position) => ({
      branch,
      position,
      prior: done.find((d) => d.branch === branch.name),
    }))
    .filter((x) => x.prior?.status !== 'completed');
  // Every branch needs an agent before any run starts, so a group never starts half.
  const picks: { id: string; pick: AgentPick }[] = [];
  for (const { branch } of todo) {
    const agent =
      branch.targetKind === 'agent'
        ? { id: branch.target, pick: 'fixed' as const }
        : await pickAgent(tx, branch.target, killSwitch, step.project_id);
    if (!agent) return wait(tx, inst.id, 'no_agent');
    picks.push(agent);
  }
  // A new visit is handed the previous step's report (all its branches when it was parallel too).
  const handed =
    inst.current_run_id && !done.length ? await handoffFor(db, inst.current_run_id) : '';
  const confirm = step.approval_before || review ? 'confirm' : null;
  const started: string[] = [];
  for (const [i, { branch, position, prior }] of todo.entries()) {
    const input = prior ? await retryInput(tx, prior.runId) : handed;
    const runId = await startBranch(tx, inst, task, step, branch, picks[i]!.id, input, confirm);
    await tx`INSERT INTO workflow_branch_runs(instance_id,step_id,depth,branch,position,run_id)
      VALUES(${inst.id},${step.id},${inst.depth},${branch.name},${position},${runId})
      ON CONFLICT (instance_id,step_id,depth,branch) DO UPDATE SET run_id=excluded.run_id`;
    await recordHandoff(tx, inst, step, runId, picks[i]!.id, picks[i]!.pick, null, {
      name: branch.name,
      fromRunId: prior?.runId ?? inst.current_run_id,
    });
    started.push(runId);
  }
  // One card for the whole group (D4): allowing it releases every branch run.
  if (confirm)
    await askInbox(tx, started[0]!, {
      action: 'start_step',
      instanceId: inst.id,
      stepName: step.name,
      taskTitle: task.title,
      reason: null,
      title: review ?? `Start ${step.name}?`,
    });
  await tx`UPDATE workflow_instances SET status='running', reason=NULL, error=NULL,
    current_run_id=${started[0] ?? inst.current_run_id}, updated_at=now() WHERE id=${inst.id}`;
}

/** What a branch run again is handed: what its stopped run was handed, plus where it stopped. */
async function retryInput(tx: TransactionSql, stoppedRunId: string) {
  const [from] = await tx<{ id: string | null }[]>`SELECT from_run_id AS id FROM handoffs
    WHERE to_run_id=${stoppedRunId} ORDER BY created_at LIMIT 1`;
  const handed = from?.id ? await handoffFor(db, from.id) : '';
  const note =
    'An earlier attempt at this branch did not finish. Its notes may already be in the task or ' +
    'its comments: check them and continue from there.';
  return handed ? `${handed}\n\n${note}` : note;
}

/** Inserts one branch's queued run: its own prompt, the step's report line, read-only (D1). */
async function startBranch(
  tx: TransactionSql,
  inst: Instance,
  task: ParallelTask,
  step: ParallelStep,
  branch: WorkflowBranch,
  agentId: string,
  handoff: string,
  confirm: string | null,
) {
  const transition = transitionSchema.parse(step.transition);
  const rendered = renderStepPrompt(
    branch.promptTemplate,
    { title: task.title, description: task.description, url: task.external_url },
    handoff,
    transition,
  );
  const prompt = step.unattended ? `${rendered}\n\n${UNATTENDED_NOTE}` : rendered;
  const { launch, carry } = await resolveLaunch(
    tx,
    launchSchema.parse({ projectId: step.project_id, taskId: task.id, agentId, prompt }),
    { readOnly: true, startedBy: inst.started_by },
  );
  const input = {
    ...launch,
    ...carry,
    workflowInstanceId: inst.id,
    stepId: step.id,
    branch: branch.name,
    readOnly: true,
    ...(step.unattended
      ? {
          unattended: true,
          maxDenials: step.max_denials,
          ...(step.permission_review === 'auto' ? { autoReview: true } : {}),
        }
      : {}),
    ...(owesReport(transition) && launch.provider === 'claude' ? { stepReport: true } : {}),
    ...(inst.worktree ? { worktree: inst.worktree } : {}),
  };
  const [run] =
    await tx`INSERT INTO runs(project_id,task_id,provider,prompt,input,agent_id,reason,started_by)
    VALUES(${launch.projectId},${task.id},${launch.provider!},${launch.prompt},${tx.json(input)},
      ${agentId},${confirm},${inst.started_by}) RETURNING id`;
  return run.id as string;
}

/**
 * The runs of the parallel group `runId` belongs to (same instance, step and visit), `runId`
 * first; just `[runId]` for a run outside any group.
 */
export async function groupRunIds(tx: TransactionSql, runId: string) {
  const rows = await tx<{ runId: string }[]>`SELECT b2.run_id AS "runId"
    FROM workflow_branch_runs b JOIN workflow_branch_runs b2 ON b2.instance_id = b.instance_id
      AND b2.step_id = b.step_id AND b2.depth = b.depth
    WHERE b.run_id = ${runId} ORDER BY b2.position`;
  return [runId, ...rows.map((x) => x.runId).filter((x) => x !== runId)];
}

export type FinishedGroup = {
  id: string;
  workflowId: string;
  taskId: string;
  currentStepId: string;
  loops: Record<string, number>;
  depth: number;
  loopLimit: number;
  maxDepth: number | null;
  unattended: boolean;
};

const TERMINAL = ['completed', 'failed', 'cancelled', 'interrupted'];

/**
 * Running instances on a parallel step whose branch runs of this visit have all ended, the last
 * at least 10 s ago (the runner releases the folder lock only after it reports the end).
 */
export const finishedGroups = (tx: TransactionSql) => tx<FinishedGroup[]>`
  SELECT i.id, i.workflow_id AS "workflowId", i.task_id AS "taskId",
    i.current_step_id AS "currentStepId", i.loops, i.depth, w.loop_limit AS "loopLimit",
    w.max_depth AS "maxDepth", w.unattended
  FROM workflow_instances i JOIN workflows w ON w.id = i.workflow_id
  JOIN workflow_steps s ON s.id = i.current_step_id
  WHERE i.status = 'running' AND s.target_kind = 'parallel'
    AND EXISTS (SELECT 1 FROM workflow_branch_runs b WHERE b.instance_id = i.id
      AND b.step_id = s.id AND b.depth = i.depth)
    AND NOT EXISTS (SELECT 1 FROM workflow_branch_runs b JOIN runs r ON r.id = b.run_id
      WHERE b.instance_id = i.id AND b.step_id = s.id AND b.depth = i.depth
        AND (r.status NOT IN ${tx(TERMINAL)} OR r.updated_at > now() - interval '10 seconds'))
  ORDER BY i.updated_at LIMIT 50`;

type Ended = {
  branch: string;
  runId: string;
  status: 'completed' | 'failed' | 'cancelled' | 'interrupted';
  reason: string | null;
  error: string | null;
  worktree: string | null;
  limitedUntil: Date | null;
};

/**
 * Joins a parallel step whose branches have all ended (wait for all, D3). A branch run that did
 * not complete stops the instance on that run, as one step's run would (Continue runs only that
 * branch). Otherwise the joined status (blocked > failed > success, D2) routes the step.
 */
export async function joinGroup(tx: TransactionSql, g: FinishedGroup, killSwitch: KillSwitch) {
  const ended = await tx<Ended[]>`SELECT b.branch, r.id AS "runId", r.status, r.reason, r.error,
      r.worktree, r.limited_until AS "limitedUntil"
    FROM workflow_branch_runs b JOIN runs r ON r.id = b.run_id
    WHERE b.instance_id=${g.id} AND b.step_id=${g.currentStepId} AND b.depth=${g.depth}
    ORDER BY b.position`;
  const worktree = ended.find((x) => x.worktree)?.worktree;
  if (worktree)
    await tx`UPDATE workflow_instances SET worktree=${worktree} WHERE id=${g.id} AND worktree IS NULL`;
  const steps = (
    await tx`SELECT id, name, target_kind, transition FROM workflow_steps WHERE workflow_id=${g.workflowId} ORDER BY position`
  ).map((x) => ({
    id: x.id as string,
    name: x.name as string,
    targetKind: x.target_kind as string,
    transition: transitionSchema.parse(x.transition),
  }));
  const current = steps.find((x) => x.id === g.currentStepId)!.transition;
  const stopped = ended.find((x) => x.status !== 'completed');
  if (stopped) return stopOn(tx, g, steps, stopped);
  const reports = await Promise.all(ended.map((x) => stepReport(db, x.runId, current)));
  for (const [i, report] of reports.entries())
    if (report)
      await tx`UPDATE runs SET outcome=${report.status}, report=${tx.json(report)},
        verdict=${verdictOfOutcome(report.status)} WHERE id=${ended[i]!.runId}`;
  if (owesReport(current) && g.unattended && (await nudgeMissing(tx, g, ended, reports))) return;
  const statuses = reports.map((r) => r?.status ?? null);
  const outcome = owesReport(current) ? joinOutcome(statuses) : null;
  // The run the instance points at: the first missing, blocked or failed branch, else the first.
  const lead = owesReport(current) ? leadIndex(statuses, outcome) : 0;
  await tx`UPDATE workflow_instances SET current_run_id=${ended[lead]!.runId} WHERE id=${g.id}`;
  const joined = joinReports(ended, reports, outcome);
  const next = nextStep(g, steps, { status: 'completed', reason: null, outcome });
  if (outcome)
    await commentReview(
      tx,
      g,
      steps,
      outcome,
      ended.map((x, i) => ({ runId: x.runId, report: reports[i]!, branch: x.branch })),
    );
  if (await holdForDeliverables(tx, g.id, g.currentStepId, current, next, outcome)) return;
  switch (next.kind) {
    case 'step':
    case 'escalate':
      await tx`UPDATE workflow_instances SET current_step_id=${next.stepId},
        loops=${tx.json(next.loops)}, depth=${next.depth}, updated_at=now() WHERE id=${g.id}`;
      return next.kind === 'step'
        ? startGuarded(tx, g.id, killSwitch, reviewTitle(current, joined, steps, next.stepId))
        : escalate(
            tx,
            g.id,
            'escalated',
            next.reason,
            blockedNote(next.reason, joined, next.error),
          );
    case 'end':
      for (const x of ended)
        await tx`INSERT INTO handoffs(instance_id,from_run_id,reason) VALUES(${g.id},${x.runId},'end')
          ON CONFLICT DO NOTHING`;
      await tx`UPDATE workflow_instances SET status='done', reason=NULL, updated_at=now() WHERE id=${g.id}`;
      return setTaskStatus(tx, g.taskId, 'done');
    default:
      throw new Error(`Parallel step could not go on (${next.kind})`);
  }
}

/** A branch run failed, was interrupted or cancelled: the instance stops on it like on one step. */
async function stopOn(
  tx: TransactionSql,
  g: FinishedGroup,
  steps: { id: string; name: string; transition: ReturnType<typeof transitionSchema.parse> }[],
  x: Ended,
) {
  await tx`UPDATE workflow_instances SET current_run_id=${x.runId} WHERE id=${g.id}`;
  if (x.status === 'failed' && x.reason === 'provider_limit')
    return waitForLimit(tx, g.id, x.limitedUntil);
  const next = nextStep(g, steps, { status: x.status, reason: x.reason });
  if (next.kind === 'cancel') {
    await tx`UPDATE workflow_instances SET status='cancelled', updated_at=now() WHERE id=${g.id}`;
    return;
  }
  if (next.kind !== 'wait') throw new Error(`Branch ${x.branch} ended ${x.status}`);
  const error = x.error ? `${x.branch}: ${x.error}` : `${x.branch} ended ${x.status}`;
  return escalate(tx, g.id, 'waiting', next.reason, error.slice(0, 2000));
}

/** Unattended: branches that ended without a report finish in their own session first. */
async function nudgeMissing(
  tx: TransactionSql,
  g: FinishedGroup,
  ended: Ended[],
  reports: (StoredReport | null)[],
) {
  const [step] = await tx`SELECT transition FROM workflow_steps WHERE id=${g.currentStepId}`;
  const transition = transitionSchema.parse(step.transition);
  let nudged = false;
  for (const [i, x] of ended.entries()) {
    if (reports[i] || (await recordedHandoff(db, x.runId))) continue;
    const created = await nudgeRun(tx, g.id, x.runId, g.currentStepId, transition, x.branch);
    if (!created) continue;
    await tx`UPDATE workflow_branch_runs SET run_id=${created} WHERE run_id=${x.runId}`;
    nudged = true;
  }
  return nudged;
}

const leadIndex = (statuses: (Outcome | null)[], outcome: Outcome | null) =>
  outcome === 'success' ? 0 : Math.max(0, statuses.indexOf(outcome));

/**
 * One report for the whole step, read by `review_if` and a blocked escalation: each branch's
 * summary and list items, prefixed with the branch name.
 */
export function joinReports(
  ended: { branch: string }[],
  reports: (StoredReport | null)[],
  outcome: Outcome | null,
): StoredReport | null {
  if (!outcome) return null;
  const items = (key: 'warnings' | 'assumptions' | 'questions' | 'artifacts') =>
    ended.flatMap((x, i) => (reports[i]?.[key] ?? []).map((v) => `${x.branch}: ${v}`)).slice(0, 20);
  const summary = ended
    .map((x, i) => (reports[i]?.summary ? `${x.branch}: ${reports[i]!.summary}` : null))
    .filter(Boolean)
    .join('\n');
  return {
    status: outcome,
    summary: summary || null,
    warnings: items('warnings'),
    assumptions: items('assumptions'),
    questions: items('questions'),
    artifacts: items('artifacts'),
    source: 'structured',
  };
}
