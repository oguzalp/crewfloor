import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import {
  finishPrompt,
  hasLabel,
  MAX_NUDGES,
  reportLine,
  type StoredReport,
  type Transition,
  heldBy,
  nextStep,
  killSwitchSchema,
  owesReport,
  launchSchema,
  pickReason,
  rankAgents,
  redact,
  renderStepPrompt,
  feedbackSummary,
  targetName,
  transitionSchema,
  UNATTENDED_NOTE,
  type AgentPick,
  type KillSwitch,
  type TaskStatus,
  type WorkflowApproval,
} from '@crewfloor/shared';
import { db } from './db.js';
import { FALLBACK_WAIT_MS } from './provider-limits.js';
import { resolveLaunch } from './launch-agent.js';
import { mergeFeedback } from './merge-feedback.js';
import { paidBy, projectSignInRefusal } from './own-sign-in.js';
import { handoffFor } from './run-result.js';
import { startMerge, type MergeStep } from './workflow-merge.js';
import { startOpenPull } from './workflow-open-pull.js';
import { startParallel, type ParallelStep } from './workflow-parallel.js';

export type Instance = {
  id: string;
  workflow_id: string;
  task_id: string;
  current_step_id: string;
  current_run_id: string | null;
  worktree: string | null;
  // #272: every run of the instance counts as started by this person, whoever answers its cards.
  started_by: string | null;
  status: string;
  reason: string | null;
  depth: number;
};
// #159: a step run again after changes its session could not take; not every prompt has {{handoff}}.
const CHANGES_NOTE =
  "A person asked for changes to the deliverables of this step's earlier run. Their notes are in the task's comments: read them with the read_task tool, make the changes and add each file again under the same name.";
type Picked = { id: string; pick: AgentPick };

// 765432 = dispatch, 765433 = schedules. Serializes ticks with manual starts and inbox answers.
export const lockWorkflows = (tx: TransactionSql) => tx`SELECT pg_advisory_xact_lock(765434)`;

export const loadKillSwitch = async (tx: TransactionSql) => {
  const [row] = await tx`SELECT value FROM settings WHERE key='killSwitch'`;
  return killSwitchSchema.parse(row?.value ?? {});
};

/**
 * enqueueStatus() in task-sources.ts does the same on the drizzle client; the workflow
 * transaction runs on postgres.js, so the push is written here. `done` is never overwritten.
 */
export async function setTaskStatus(tx: TransactionSql, taskId: string, status: TaskStatus) {
  const changed =
    await tx`UPDATE tasks SET status=${status} WHERE id=${taskId} AND status NOT IN ('done', ${status}) RETURNING id`;
  if (!changed.length) return;
  const replaced = await tx`DELETE FROM task_outbox
    WHERE task_id=${taskId} AND op='status' AND done_at IS NULL RETURNING payload`;
  const reopen = replaced.some((x) => x.payload.reopen) && { reopen: true };
  await tx`INSERT INTO task_outbox(task_id,op,payload,key)
    SELECT t.id, 'status', ${tx.json({ status, ...reopen })}, NULL FROM tasks t
    JOIN task_sources ts ON ts.id = t.source_id WHERE t.id=${taskId} AND ts.kind <> 'local'`;
}

/** Least loaded agent with the role that no kill switch holds; undefined when there is none. */
/** SQL for `worksIn()`; the agents table is not joined to another one with `project_ids`. */
export const inProject = (tx: TransactionSql, projectId: string) =>
  tx`(cardinality(project_ids) = 0 OR ${projectId}::uuid = ANY(project_ids))`;

/** An active agent by its name, whatever the case; people and models name agents, not only roles. */
export async function agentByName(tx: TransactionSql, name: string, projectId: string) {
  const [agent] = await tx<{ id: string }[]>`SELECT id FROM agents
    WHERE lower(trim(name)) = lower(trim(${name})) AND archived_at IS NULL AND role <> 'ceo'
      AND ${inProject(tx, projectId)}
    ORDER BY created_at LIMIT 1`;
  return agent?.id;
}

export async function pickAgent(
  tx: TransactionSql,
  role: string,
  killSwitch: KillSwitch,
  projectId: string,
) {
  const rows = await tx<
    {
      id: string;
      name: string;
      departmentId: string | null;
      cap: number;
      active: number;
      lastRunAt: Date | null;
    }[]
  >`SELECT a.id, a.name, a.department_id AS "departmentId", a.max_concurrent_runs AS cap,
      count(r.id) FILTER (WHERE r.status IN ('queued','dispatching','running','waiting_approval'))::int AS active,
      max(r.created_at) AS "lastRunAt"
    FROM agents a LEFT JOIN runs r ON r.agent_id = a.id
    WHERE lower(trim(a.role)) = lower(trim(${role})) AND a.archived_at IS NULL
      AND ${inProject(tx, projectId)} GROUP BY a.id`;
  const [agent] = rankAgents(
    rows.filter((a) => !heldBy(killSwitch, { agentId: a.id, departmentId: a.departmentId })),
  );
  return agent && { id: agent.id, pick: pickReason(agent) };
}

export const wait = (
  tx: TransactionSql,
  id: string,
  reason: 'task_busy' | 'no_agent' | 'dependencies',
  note: string | null = null,
) =>
  tx`UPDATE workflow_instances SET status='waiting', reason=${reason}, error=${note}, updated_at=now()
    WHERE id=${id} AND (status <> 'waiting' OR reason IS DISTINCT FROM ${reason}
      OR error IS DISTINCT FROM ${note})`;

/** Tasks this one depends on that are not done: the ref while not imported, else the title. */
const openDependencies = (tx: TransactionSql, taskId: string) => tx<{ name: string }[]>`
  SELECT CASE WHEN t.id IS NULL THEN d.depends_on_ref ELSE t.title END AS name
  FROM task_dependencies d LEFT JOIN tasks t ON t.id = d.depends_on_task_id
  WHERE d.task_id = ${taskId} AND (t.id IS NULL OR t.status <> 'done') ORDER BY 1`;

const stopTitles: Record<string, (step: string) => string> = {
  loop_limit: (step) => `Loop limit reached before ${step}`,
  max_depth: (step) => `Hand-off limit reached before ${step}`,
  agent_declined: (step) => `${step} handed the task back to you`,
  agent_blocked: (step) => `${step} is blocked and needs you`,
  tests_gate: (step) => `${step}: tests do not meet the gate`,
  budget: (step) => `${step} was stopped by its budget`,
  interrupted: (step) => `${step} was interrupted`,
};

export async function askInbox(
  tx: TransactionSql,
  runId: string,
  request: Omit<WorkflowApproval, 'kind'>,
) {
  const body = { kind: 'workflow', ...request };
  await tx`INSERT INTO approvals(id,run_id,request) VALUES(${randomUUID()},${runId},${tx.json(body)})`;
}

/**
 * Stops the instance for a human: the task goes `blocked` and one inbox item lands on the step
 * run (approvals need a run). The step to try again is the instance's `current_step_id`.
 */
export async function escalate(
  tx: TransactionSql,
  instanceId: string,
  status: 'waiting' | 'escalated',
  reason: string,
  error: string | null = null,
) {
  const [inst] = await tx`UPDATE workflow_instances SET status=${status}, reason=${reason},
    error=${error}, updated_at=now() WHERE id=${instanceId}
    RETURNING task_id, current_step_id, current_run_id`;
  await setTaskStatus(tx, inst.task_id, 'blocked');
  // shortcut: a first step that never got a run has no inbox item; the instance shows the error.
  if (!inst.current_run_id) return;
  const [info] = await tx`SELECT s.name, s.target_kind, s.transition, t.title,
      (SELECT input->'merge'->'feedback' <> 'null'::jsonb FROM runs
        WHERE id=${inst.current_run_id} AND input->>'stepId' = s.id::text) AS feedback
    FROM workflow_steps s, tasks t WHERE s.id=${inst.current_step_id} AND t.id=${inst.task_id}`;
  // #178: a merge step's card can send the pull request back when the step has a way back.
  const back =
    info.target_kind === 'merge_gate' && info.feedback
      ? transitionSchema.parse(info.transition).on_needs_work
      : null;
  const action =
    reason === 'interrupted'
      ? 'interrupted'
      : ['loop_limit', 'max_depth', 'agent_declined', 'agent_blocked', 'tests_gate'].includes(
            reason,
          )
        ? 'escalated'
        : 'step_failed';
  await askInbox(tx, inst.current_run_id, {
    action,
    instanceId,
    stepName: info.name,
    taskTitle: info.title,
    reason,
    title: (stopTitles[reason] ?? ((step: string) => `${step} failed`))(info.name),
    ...(error ? { error } : {}),
    ...(back ? { sendBackTo: targetName(back)! } : {}),
  });
}

/**
 * Starts the instance's current step: one run on the task, never two (the task row is locked and
 * any open run on it makes the instance wait `task_busy`). Writes the hand-off row and its event.
 * A step with `approval_before` gets its run queued with reason `confirm` and an inbox item.
 */
/** #27: how a branch step was decided, shown on the hand-off into the step it chose. */
type Branched = { step: string; label: string; matched: boolean };
type BranchStep = { id: string; name: string; workflow_id: string };
export type ParallelTask = {
  id: string;
  title: string;
  description: string;
  external_url: string | null;
};

export async function startStep(
  tx: TransactionSql,
  instanceId: string,
  killSwitch: KillSwitch,
  human = false,
  branched: Branched | null = null,
  // #106: the previous step's report asks a person first; the inbox card carries this title.
  review: string | null = null,
): Promise<unknown> {
  const [inst] = await tx<
    Instance[]
  >`SELECT * FROM workflow_instances WHERE id=${instanceId} FOR UPDATE`;
  const [task] =
    await tx`SELECT id, title, description, external_url FROM tasks WHERE id=${inst.task_id} FOR UPDATE`;
  // Only the first step waits for dependencies; a started workflow is not held by a reopened one.
  if (!inst.current_run_id) {
    const open = await openDependencies(tx, task.id);
    if (open.length)
      return wait(tx, inst.id, 'dependencies', `Waiting for ${open.map((d) => d.name).join(', ')}`);
  }
  const [busy] =
    await tx`SELECT 1 FROM runs WHERE task_id=${task.id} AND status IN ('queued','dispatching','running','waiting_approval') LIMIT 1`;
  if (busy) return wait(tx, inst.id, 'task_busy');
  const [step] =
    await tx`SELECT s.*, w.project_id, w.unattended, w.max_denials, w.permission_review FROM workflow_steps s JOIN workflows w ON w.id = s.workflow_id
    WHERE s.id = ${inst.current_step_id}`;
  if (step.target_kind === 'branch')
    return takeBranch(tx, inst, step as unknown as BranchStep, killSwitch, human);
  if (step.target_kind === 'parallel')
    return startParallel(tx, inst, task as ParallelTask, step as ParallelStep, killSwitch, review);
  if (step.target_kind === 'open_pr')
    return startOpenPull(tx, inst, task as ParallelTask, step as MergeStep, review);
  if (step.target_kind === 'merge_gate')
    return startMerge(
      tx,
      inst,
      task as { id: string; title: string },
      step as MergeStep,
      human,
      review,
    );
  const agent: Picked | undefined =
    step.target_kind === 'agent'
      ? { id: step.target, pick: 'fixed' }
      : await pickAgent(tx, step.target, killSwitch, step.project_id);
  if (!agent) return wait(tx, inst.id, 'no_agent');
  // Committed events of a finished run; read on the ORM pool, which handoffFor() is written for.
  const handoff = inst.current_run_id ? await stepInput(tx, inst) : '';
  const transition = transitionSchema.parse(step.transition);
  // #178: a step a pull request came back to must see why, whether its prompt has {{handoff}} or not.
  const returned = inst.current_run_id ? await mergeFeedback(db, inst.current_run_id) : null;
  const unseen = returned && !/\{\{\s*handoff\s*\}\}/.test(step.prompt_template);
  const rendered = renderStepPrompt(
    step.prompt_template,
    { title: task.title, description: task.description, url: task.external_url },
    handoff,
    transition,
  );
  // An unattended workflow: nobody answers while it runs, so the agent decides, notes it, finishes.
  const prompt = [
    rendered,
    unseen && handoff,
    inst.reason === 'deliverables' && CHANGES_NOTE,
    step.unattended && UNATTENDED_NOTE,
  ]
    .filter(Boolean)
    .join('\n\n');
  // An archived or missing fixed agent throws here; the caller escalates the instance.
  const { launch, agentId, carry } = await resolveLaunch(
    tx,
    launchSchema.parse({ projectId: step.project_id, taskId: task.id, agentId: agent.id, prompt }),
    { startedBy: inst.started_by },
  );
  const input = {
    ...launch,
    ...carry,
    workflowInstanceId: inst.id,
    stepId: step.id,
    ...(step.unattended
      ? {
          unattended: true,
          maxDenials: step.max_denials,
          ...(step.permission_review === 'auto' ? { autoReview: true } : {}),
        }
      : {}),
    // #106: Claude steps that route by a status return their report as structured output.
    ...(owesReport(transition) && launch.provider === 'claude' ? { stepReport: true } : {}),
    ...(inst.worktree ? { worktree: inst.worktree } : {}),
  };
  const confirm = step.approval_before || review ? 'confirm' : null;
  const [run] =
    await tx`INSERT INTO runs(project_id,task_id,provider,prompt,input,agent_id,reason,started_by) VALUES(${launch.projectId},${task.id},${launch.provider!},${launch.prompt},${tx.json(input)},${agentId},${confirm},${inst.started_by}) RETURNING id`;
  if (confirm)
    await askInbox(tx, run.id, {
      action: 'start_step',
      instanceId: inst.id,
      stepName: step.name,
      taskTitle: task.title,
      reason: null,
      title: review ?? `Start ${step.name}?`,
    });
  await recordHandoff(
    tx,
    inst,
    { id: step.id, name: step.name },
    run.id,
    agent.id,
    agent.pick,
    branched,
  );
  await tx`UPDATE workflow_instances SET status='running', reason=NULL, error=NULL, current_run_id=${run.id}, updated_at=now() WHERE id=${inst.id}`;
}

/**
 * What a step is handed. Normally the previous step's answer. When the step runs again after its
 * own run stopped (a provider limit, #100, or Try again), it gets what that run was handed, not
 * the stopped run's own answer, plus a note that earlier work may be in the worktree.
 */
async function stepInput(tx: TransactionSql, inst: Instance) {
  const chain = await tx<{ id: string; stepId: string | null; reason: string | null }[]>`
    WITH RECURSIVE back AS (
      SELECT r.id, r.input->>'stepId' AS step_id, r.reason, 0 AS n FROM runs r
      WHERE r.id = ${inst.current_run_id}
      UNION ALL
      SELECT h.from_run_id, r.input->>'stepId', r.reason, b.n + 1 FROM back b
      JOIN handoffs h ON h.to_run_id = b.id JOIN runs r ON r.id = h.from_run_id
      WHERE b.step_id = ${inst.current_step_id} AND b.n < 20
    )
    SELECT id, step_id AS "stepId", reason FROM back ORDER BY n`;
  const [last] = chain;
  if (!last || last.stepId !== inst.current_step_id) return handoffFor(db, inst.current_run_id!);
  const source = chain.find((x) => x.stepId !== inst.current_step_id);
  const handed = source ? await handoffFor(db, source.id) : '';
  // #159: that run did finish; startStep() says what the person asked to change.
  if (inst.reason === 'deliverables') return handed;
  const why =
    last.reason === 'provider_limit' ? "it reached the provider's usage limit" : 'it stopped';
  const note = `An earlier attempt at this step did not finish (${why}). Its work may already be in the worktree or on the branch: check it and continue from there.`;
  return handed ? `${handed}\n\n${note}` : note;
}

/**
 * #27: a branch step runs nothing. It reads the task's labels now, moves the instance to the step
 * it names (counting depth and loops like any hand-off) and starts that step in the same tick.
 */
async function takeBranch(
  tx: TransactionSql,
  inst: Instance,
  step: BranchStep,
  killSwitch: KillSwitch,
  human: boolean,
): Promise<unknown> {
  const [state] = await tx`SELECT i.loops, i.depth, w.loop_limit, w.max_depth
    FROM workflow_instances i JOIN workflows w ON w.id = i.workflow_id WHERE i.id=${inst.id}`;
  const [task] = await tx`SELECT labels FROM tasks WHERE id=${inst.task_id}`;
  const rows =
    await tx`SELECT id, name, transition FROM workflow_steps WHERE workflow_id=${step.workflow_id} ORDER BY position`;
  const steps = rows.map((x) => ({
    id: x.id as string,
    name: x.name as string,
    transition: transitionSchema.parse(x.transition),
  }));
  const label = steps.find((x) => x.id === step.id)!.transition.on_label!.label;
  const matched = hasLabel(task.labels as string[], label);
  const next = nextStep(
    {
      currentStepId: step.id,
      loops: state.loops,
      depth: state.depth,
      loopLimit: state.loop_limit,
      maxDepth: state.max_depth,
    },
    steps,
    { status: 'completed', reason: null, label: matched },
  );
  switch (next.kind) {
    case 'end':
      // The run before the branch (if any) ends the workflow; a start without one ends without.
      if (inst.current_run_id)
        await tx`INSERT INTO handoffs(instance_id,from_run_id,reason,payload)
          VALUES(${inst.id},${inst.current_run_id},'end',${tx.json({ branch: step.name, label, matched })})
          ON CONFLICT DO NOTHING`;
      await tx`UPDATE workflow_instances SET status='done', reason=NULL, error=NULL, updated_at=now() WHERE id=${inst.id}`;
      return setTaskStatus(tx, inst.task_id, 'done');
    case 'step':
      await tx`UPDATE workflow_instances SET current_step_id=${next.stepId},
        loops=${tx.json(next.loops)}, depth=${next.depth}, updated_at=now() WHERE id=${inst.id}`;
      return startStep(tx, inst.id, killSwitch, human, { step: step.name, label, matched });
    case 'escalate':
      await tx`UPDATE workflow_instances SET current_step_id=${next.stepId},
        loops=${tx.json(next.loops)}, depth=${next.depth}, updated_at=now() WHERE id=${inst.id}`;
      return escalate(tx, inst.id, 'escalated', next.reason, next.error ?? null);
    default:
      throw new Error(`Branch step "${step.name}" could not decide`);
  }
}

export async function recordHandoff(
  tx: TransactionSql,
  inst: Instance,
  step: { id: string; name: string },
  runId: string,
  agentId: string | null,
  pick: AgentPick,
  branched: Branched | null = null,
  // #139: a parallel step's branch, and the run it starts after (else the instance's current run).
  lane: { name: string; fromRunId: string | null } | null = null,
  // #279: without an agent the step opens the pull request, else it merges it.
  opensPull = false,
) {
  const fromRunId = lane ? lane.fromRunId : inst.current_run_id;
  const [from] = fromRunId
    ? await tx`SELECT r.agent_id, a.name AS agent_name, s.name FROM runs r
        LEFT JOIN agents a ON a.id = r.agent_id
        LEFT JOIN workflow_steps s ON s.id::text = r.input->>'stepId' WHERE r.id=${fromRunId}`
    : [];
  const reason = from ? 'next' : 'start';
  const [handoff] =
    await tx`INSERT INTO handoffs(instance_id,from_run_id,to_step_id,to_run_id,reason,parallel_branch) VALUES(${inst.id},${fromRunId},${step.id},${runId},${reason},${lane?.name ?? null}) RETURNING id`;
  const gateName = opensPull ? 'Open pull request' : 'Merge gate';
  const [toAgent] = agentId
    ? await tx`SELECT name FROM agents WHERE id=${agentId}`
    : [{ name: gateName }];
  const returned = fromRunId ? await mergeFeedback(db, fromRunId) : null;
  const data = {
    instanceId: inst.id,
    workflowId: inst.workflow_id,
    taskId: inst.task_id,
    fromStep: from?.name ?? null,
    toStep: step.name,
    fromAgentId: from?.agent_id ?? null,
    fromAgentName: from?.agent_name ?? null,
    toAgentId: agentId,
    toAgentName: toAgent.name,
    pick,
    reason,
    ...(branched ? { branch: branched } : {}),
    // #178: why the merge step sent it here.
    ...(returned ? { why: feedbackSummary(returned) } : {}),
    ...(lane ? { parallelBranch: lane.name } : {}),
  };
  await tx`INSERT INTO events(id,run_id,source_id,sequence,type,data) VALUES(${randomUUID()},${runId},${'handoff:' + handoff.id},0,'handoff',${tx.json(data)}) ON CONFLICT DO NOTHING`;
}

export const errorText = (e: unknown) =>
  String(redact(e instanceof Error ? e.message : String(e))).slice(0, 2000);

/** One bad workflow (archived agent, damaged step) escalates its own instance and never blocks the tick. */
export async function startGuarded(
  tx: TransactionSql,
  instanceId: string,
  killSwitch: KillSwitch,
  review: string | null = null,
) {
  try {
    await tx.savepoint((sp) => startStep(sp, instanceId, killSwitch, false, null, review));
  } catch (e) {
    await escalate(tx, instanceId, 'escalated', 'step_failed', errorText(e));
  }
}

/** #106: what a `blocked` report escalates with: its summary and questions, for the inbox card. */
export function blockedNote(reason: string, report: StoredReport | null, error?: string) {
  if (reason !== 'agent_blocked' || !report) return error ?? null;
  const questions = report.questions.map((x) => `- ${x}`).join('\n');
  return [report.summary, questions && `Questions:\n${questions}`].filter(Boolean).join('\n\n');
}

/**
 * A follow-up run in the same session (same worktree, same agent) that asks for the missing
 * report, at most MAX_NUDGES per run chain. Null when the run has no session to continue
 * (OpenRouter) or the nudges are used up. The caller makes it the step's (or branch's) run.
 */
export async function nudgeRun(
  tx: TransactionSql,
  instanceId: string,
  runId: string,
  stepId: string,
  transition: Transition,
  lane: string | null = null,
) {
  const [run] = await tx`SELECT input->>'nudge' AS nudge FROM runs WHERE id=${runId}`;
  const done = Number(run?.nudge ?? 0);
  if (done >= MAX_NUDGES) return null;
  const prompt = finishPrompt(reportLine(transition));
  const extra = { nudge: done + 1 };
  return followUpRun(tx, { instanceId, runId, stepId, prompt, extra, reason: 'nudge', lane });
}

/**
 * #224: the message a person left on the step's run, as that step's next run. It is claimed in the
 * caller's transaction, so it starts exactly one run. Null without a message, or when the run has
 * no session to continue: the message then stays with the run and says so.
 */
export async function messageForStep(
  tx: TransactionSql,
  f: { id: string; runId: string; currentStepId: string },
  transition: Transition | null,
) {
  const [m] = await tx`SELECT id, prompt, sent_by FROM queued_messages WHERE run_id=${f.runId}
    AND error IS NULL FOR UPDATE`;
  if (!m) return null;
  const [run] = await tx`SELECT project_id, provider, input->'connection'->>'kind' AS kind
    FROM runs WHERE id=${f.runId}`;
  // #272: the workflow goes on without a message whose sender may not use the agent's sign-in.
  const pays = paidBy(run.kind ?? undefined, run.provider);
  const refusal = await projectSignInRefusal(tx, run.project_id, pays, m.sent_by);
  if (refusal) {
    await tx`UPDATE queued_messages SET error=${refusal} WHERE run_id=${f.runId}`;
    return null;
  }
  const line = transition && owesReport(transition) ? reportLine(transition) : null;
  const created = await followUpRun(tx, {
    id: m.id,
    instanceId: f.id,
    runId: f.runId,
    stepId: f.currentStepId,
    prompt: line ? `${m.prompt}\n\n${line}` : m.prompt,
    // The person's message starts the count of reminders again.
    extra: { nudge: 0 },
    sentBy: m.sent_by,
    reason: 'message',
    lane: null,
  });
  if (created) await tx`DELETE FROM queued_messages WHERE run_id=${f.runId}`;
  else
    await tx`UPDATE queued_messages SET error='This agent has no session that can continue'
      WHERE run_id=${f.runId}`;
  return created;
}

type FollowUp = {
  id?: string;
  instanceId: string;
  runId: string;
  stepId: string;
  prompt: string;
  extra: Record<string, unknown>;
  // The person whose message it is; left out, it goes on as the run before it.
  sentBy?: string | null;
  reason: string;
  lane: string | null;
};
/** Another run of the step in the same session and worktree; null without a session. */
async function followUpRun(tx: TransactionSql, f: FollowUp) {
  const [run] =
    await tx`SELECT session_id AS "sessionId", worktree, input FROM runs WHERE id=${f.runId}`;
  if (!run?.sessionId) return null;
  const { platformTokenHash: _, baselineContextTokens: __, ...input } = run.input;
  const next = {
    ...input,
    prompt: f.prompt,
    sessionId: run.sessionId,
    ...((run.worktree ?? input.worktree) ? { worktree: run.worktree ?? input.worktree } : {}),
    ...f.extra,
  };
  const [created] =
    await tx`INSERT INTO runs(id,project_id,task_id,provider,prompt,input,agent_id,started_by)
    SELECT coalesce(${f.id ?? null}::uuid, gen_random_uuid()), project_id, task_id, provider,
      ${f.prompt}, ${tx.json(next)}, agent_id,
      ${f.sentBy === undefined ? tx`started_by` : tx`${f.sentBy}::uuid`} FROM runs WHERE id=${f.runId} RETURNING id`;
  await tx`INSERT INTO handoffs(instance_id,from_run_id,to_step_id,to_run_id,reason,parallel_branch)
    VALUES(${f.instanceId},${f.runId},${f.stepId},${created.id},${f.reason},${f.lane})`;
  return created.id as string;
}

/** #100: the step waits for the provider limit to reset; the tick starts it again then. */
export async function waitForLimit(tx: TransactionSql, instanceId: string, until: Date | null) {
  const at = until ?? new Date(Date.now() + FALLBACK_WAIT_MS);
  await tx`UPDATE workflow_instances SET status='waiting', reason='provider_limit',
    error=${`Waiting for the provider's usage limit to reset at ${at.toISOString()}`},
    retry_at=${at}, updated_at=now() WHERE id=${instanceId}`;
}
