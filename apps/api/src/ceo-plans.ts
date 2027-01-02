import type { Fragment, TransactionSql } from 'postgres';
import { z } from 'zod';
import {
  confirmPlanSchema,
  heldBy,
  PLAN_REPLACED,
  launchSchema,
  planDecision,
  planHires,
  proposePlanSchema,
  type CeoQuestion,
  type KillSwitch,
  type PlanFacts,
  type PlanHire,
  type PlanTask,
} from '@crewfloor/shared';
import { sql } from './db.js';
import { NotFoundError } from './agents.js';
import { ConflictError, ForbiddenError } from './errors.js';
import { resolveLaunch } from './launch-agent.js';
import type { Starter } from './own-sign-in.js';
import { targetAgent } from './platform-assign.js';
import type { PlatformRun } from './platform-token.js';
import { advanceBatch } from './batch-advance.js';
import { activeNames, hireIn } from './ceo-hires.js';
import { confirmGoalIn, storeGoalPlan, undoGoalIn } from './ceo-goals.js';
import { cancelRun } from './service.js';
import {
  agentByName,
  inProject,
  loadKillSwitch,
  lockWorkflows,
  pickAgent,
} from './workflow-steps.js';
import { startInstanceIn } from './workflows.js';

type Created = {
  taskId: string;
  runId: string | null;
  instanceId?: string;
  workflowId?: string;
  // #136: an existing task that was already being worked on, left as it was.
  skipped?: string;
};
type Resolved = PlanTask & { projectId: string };

/** The task's project, and whether its target exists, is enabled and not paused (#51). */
async function facts(tx: TransactionSql, task: Resolved, ks: KillSwitch): Promise<PlanFacts> {
  const [project] =
    await tx`SELECT name, auto_confirm_plans, plan_task_limit FROM projects WHERE id=${task.projectId}`;
  if (!project) throw new NotFoundError('Project not found');
  let targetFound: boolean;
  let held = false;
  if (task.taskId) {
    const [t] = await tx`SELECT 1 FROM tasks WHERE id=${task.taskId} AND archived_at IS NULL
      AND status <> 'done'`;
    if (!t) return { ...base(task, project), targetFound: false, held: false, taskMissing: true };
  }
  if (task.workflowId) {
    const [w] = await tx`SELECT 1 FROM workflows WHERE id=${task.workflowId} AND enabled
      AND project_id=${task.projectId}`;
    targetFound = !!w;
  } else if (z.guid().safeParse(task.agentOrRole).success) {
    const [a] = await tx`SELECT id, department_id FROM agents
      WHERE id=${task.agentOrRole!} AND archived_at IS NULL AND ${inProject(tx, task.projectId)}`;
    targetFound = !!a;
    held = !!a && !!heldBy(ks, { agentId: a.id, departmentId: a.department_id });
  } else targetFound = !!(await pickAgent(tx, task.agentOrRole!, ks, task.projectId));
  return { ...base(task, project), targetFound, held };
}

const base = (task: Resolved, project: Record<string, any>) => ({
  title: task.title || `task ${task.taskId}`,
  project: {
    name: project.name as string,
    autoConfirm: project.auto_confirm_plans as boolean,
    limit: project.plan_task_limit as number,
  },
});

const withProject = (tasks: PlanTask[], projectId: string): Resolved[] =>
  tasks.map((t) => ({ ...t, projectId: t.projectId ?? projectId }));

/**
 * Creates the plan's tasks in `tx`: a queued run for an agent, or a started workflow instance. A
 * step with `taskId` starts that existing task instead (#136), unless something already works on
 * it; a step with `after` waits on those steps' tasks through the workflow's dependency wait.
 */
async function createTasks(
  tx: TransactionSql,
  tasks: Resolved[],
  goal: PlanGoalLink,
  startedBy: Starter,
) {
  const created: Created[] = [];
  for (const t of tasks) {
    const taskId = t.taskId ?? (await insertTask(tx, t, goal));
    for (const n of t.after ?? []) {
      const on = created[n].taskId;
      await tx`INSERT INTO task_dependencies(task_id,depends_on_task_id,depends_on_ref)
        VALUES(${taskId},${on},${on}) ON CONFLICT DO NOTHING`;
    }
    const busy = t.taskId ? await busyReason(tx, taskId) : null;
    if (busy) {
      created.push({ taskId, runId: null, skipped: busy });
      continue;
    }
    if (t.workflowId) {
      const inst = await startInstanceIn(tx, t.workflowId, taskId, startedBy);
      created.push({
        taskId,
        runId: inst.currentRunId,
        instanceId: inst.id,
        workflowId: t.workflowId,
      });
      continue;
    }
    created.push({ taskId, runId: await queueRun(tx, t, taskId, startedBy) });
  }
  return created;
}

/** The goal new tasks are linked to (#158); a goal holds tasks of its own project only. */
type PlanGoalLink = { goal_id: string | null; project_id: string };

const insertTask = async (tx: TransactionSql, t: Resolved, goal: PlanGoalLink) =>
  (
    await tx`INSERT INTO tasks(title,description,goal_id) VALUES(${t.title},${t.brief},
      ${t.projectId === goal.project_id ? goal.goal_id : null}) RETURNING id`
  )[0].id as string;

/** Why an existing task is left alone: an open workflow or a live run is already on it. */
async function busyReason(tx: TransactionSql, taskId: string) {
  const [inst] = await tx`SELECT 1 FROM workflow_instances WHERE task_id=${taskId}
    AND status IN ('running','waiting','escalated')`;
  if (inst) return 'already in an open workflow';
  const [run] = await tx`SELECT 1 FROM runs WHERE task_id=${taskId}
    AND status IN ('queued','dispatching','running','waiting_approval')`;
  return run ? 'already has a run' : null;
}

/** Title and brief, without saying the title twice: a message's task is titled by its first line. */
const taskPrompt = (title: string, brief?: string | null) =>
  brief?.startsWith(title) ? brief : [title, brief].filter(Boolean).join('\n\n');

async function queueRun(tx: TransactionSql, t: Resolved, taskId: string, startedBy: Starter) {
  const agentId = await targetAgent(tx, t.agentOrRole!, t.projectId);
  const prompt = t.taskId
    ? `${t.title}\n\nRead the full brief with read_task before you start.${t.brief ? `\n\n${t.brief}` : ''}`
    : taskPrompt(t.title, t.brief);
  const { launch, carry } = await resolveLaunch(
    tx,
    launchSchema.parse({ projectId: t.projectId, taskId, agentId, prompt }),
    { startedBy },
  );
  const input = { ...launch, ...carry, plannedBy: 'ceo' };
  // clock_timestamp(): now() is the same for the whole plan, and runs start in this order (#158).
  const [run] =
    await tx`INSERT INTO runs(project_id,task_id,provider,prompt,input,agent_id,started_by,created_at)
    VALUES(${launch.projectId},${taskId},${launch.provider!},${launch.prompt},${tx.json(input)},${agentId},${startedBy},clock_timestamp()) RETURNING id`;
  return run.id as string;
}

/**
 * #136: a step on an existing task shows that task's own title and key on the confirm card, and
 * goes to the enabled workflow whose trigger covers the task even when the CEO named an agent:
 * the workflow, not a single agent, is how an existing task is worked on (models skip "prefer").
 */
async function withTaskInfo(tx: TransactionSql, tasks: Resolved[]): Promise<Resolved[]> {
  return Promise.all(
    tasks.map(async (t) => {
      if (!t.taskId) return byName(tx, t);
      const [row] = await tx`SELECT title, external_key, source_id FROM tasks WHERE id=${t.taskId}`;
      if (!row) return t;
      const info = { ...t, title: row.title, taskKey: row.external_key };
      const workflowId = t.workflowId ?? (await coveringWorkflow(tx, t.projectId, row.source_id));
      return workflowId ? { ...info, workflowId, agentOrRole: undefined } : info;
    }),
  );
}

/** A target that is an agent's name becomes that agent; a role that exists stays a role. */
async function byName(tx: TransactionSql, t: Resolved): Promise<Resolved> {
  if (!t.agentOrRole || z.guid().safeParse(t.agentOrRole).success) return t;
  const [role] = await tx`SELECT 1 FROM agents WHERE archived_at IS NULL
    AND lower(trim(role)) = lower(trim(${t.agentOrRole})) AND ${inProject(tx, t.projectId)} LIMIT 1`;
  const agentId = role ? undefined : await agentByName(tx, t.agentOrRole, t.projectId);
  return agentId ? { ...t, agentOrRole: agentId } : t;
}

/** The enabled workflow of the project whose trigger takes the task's source; source-bound first. */
async function coveringWorkflow(tx: TransactionSql, projectId: string, sourceId: string) {
  const [w] = await tx`SELECT id FROM workflows WHERE enabled AND project_id=${projectId}
    AND trigger IS NOT NULL
    AND (trigger->>'sourceId' IS NULL OR (trigger->>'sourceId')::uuid = ${sourceId})
    ORDER BY (trigger->>'sourceId') IS NULL, created_at LIMIT 1`;
  return (w?.id as string | undefined) ?? null;
}

type NewPlan = {
  runId: string | null;
  source: 'ceo' | 'direct';
  projectId: string;
  message: string;
  summary: string;
  tasks: PlanTask[];
  // #158
  goalId?: string | null;
  hires?: PlanHire[];
  // #272: who wrote to the CEO; a plan that needs no confirmation starts as theirs.
  startedBy?: Starter;
};

/**
 * Stores a plan. A direct (`@Name`) plan is created at once; a CEO plan is created at once only
 * when every project allows it (`planDecision`), else it waits for the confirm card with the reason.
 */
export async function storePlan(plan: NewPlan) {
  return sql.begin(async (tx) => {
    await lockWorkflows(tx);
    const tasks = await withTaskInfo(tx, withProject(plan.tasks, plan.projectId));
    const ks = await loadKillSwitch(tx);
    const hires = plan.hires ?? [];
    const decision =
      plan.source === 'direct'
        ? ({ auto: true } as const)
        : hires.length
          ? ({ auto: false, reason: 'hiring agents always asks first' } as const)
          : planDecision(await Promise.all(tasks.map((t) => facts(tx, t, ks))));
    const [row] =
      await tx`INSERT INTO ceo_plans(run_id,source,project_id,message,summary,tasks,auto,reason,goal_id,hires)
      VALUES(${plan.runId},${plan.source},${plan.projectId},${plan.message},${plan.summary},
        ${tx.json(tasks)},${decision.auto},${decision.auto ? null : decision.reason},
        ${plan.goalId ?? null},${tx.json(hires)})
      ON CONFLICT (run_id) DO NOTHING RETURNING id, project_id, goal_id, hires`;
    if (!row) throw new ConflictError('This run already proposed a plan');
    await replaceWaiting(tx, row.id);
    if (decision.auto) await confirmIn(tx, row as ConfirmRow, tasks, plan.startedBy ?? null);
    return (await tx`SELECT * FROM ceo_plans WHERE id=${row.id}`)[0];
  });
}

/** A new plan of a chat takes the place of the ones still waiting there, so one card is left. */
export async function replaceWaiting(tx: TransactionSql, planId: string) {
  await tx`UPDATE ceo_plans o SET status='dismissed', reason=${PLAN_REPLACED}, resolved_at=now()
    FROM ceo_plans n JOIN runs nr ON nr.id = n.run_id
      JOIN runs r ON r.conversation_id = nr.conversation_id
    WHERE n.id=${planId} AND o.run_id = r.id AND o.id <> n.id AND o.status='proposed'`;
}

type ConfirmRow = PlanGoalLink & { id: string; hires: PlanHire[] };

/** Hires the plan's agents, then creates its tasks; any failure rolls both back (#158). */
async function confirmIn(
  tx: TransactionSql,
  plan: ConfirmRow,
  chosen: Resolved[],
  startedBy: Starter,
  kept?: { key: string; name: string }[],
) {
  const { hires, tasks } = await hireIn(tx, plan.hires, kept, chosen);
  const created = await createTasks(tx, tasks as Resolved[], plan, startedBy);
  await tx`UPDATE ceo_plans SET status='confirmed', tasks=${tx.json(tasks)}, created=${tx.json(created)},
    hires=${tx.json(hires)}, resolved_at=now() WHERE id=${plan.id}`;
}

/** The CEO asks before it plans a new project (#158): one round, answered on the card. */
export async function storeQuestions(
  plan: {
    runId: string | null;
    projectId: string;
    message: string;
    summary: string;
    goalId: string;
  },
  questions: CeoQuestion[],
) {
  const [row] =
    await sql`INSERT INTO ceo_plans(run_id,source,project_id,message,summary,tasks,questions,goal_id)
    VALUES(${plan.runId},'ceo',${plan.projectId},${plan.message},${plan.summary},'[]',
      ${sql.json(questions)},${plan.goalId})
    ON CONFLICT (run_id) DO NOTHING RETURNING *`;
  if (!row) throw new ConflictError('This run already proposed a plan');
  return row;
}

/** Where the user finds the confirm card, for the CEO's answer. */
const cardPlace = (run: PlatformRun) =>
  `The confirm card is ${run.conversationId ? 'right under your reply in this chat' : 'in the CEO tab of the side panel'} and in Approvals; the user can change the agent there. Say so, without ids.`;

/** The platform tool `propose_plan`: only the CEO agent may call it. */
export async function proposePlan(run: PlatformRun, raw: unknown) {
  const body = proposePlanSchema.parse(raw);
  const [agent] = run.agentId ? await sql`SELECT role FROM agents WHERE id=${run.agentId}` : [];
  if (agent?.role !== 'ceo') throw new ForbiddenError('Only the CEO can propose a plan');
  const input = run.input as {
    ceoMessage?: string;
    ceoGoalId?: string;
    ceoAnswers?: CeoQuestion[];
  };
  const common = {
    runId: run.id,
    projectId: run.projectId,
    message: input.ceoMessage ?? '',
    summary: body.summary,
  };
  if (body.questions) {
    if (!input.ceoGoalId) throw new Error('Only a new project takes questions; propose tasks');
    if (input.ceoAnswers?.length)
      throw new Error('The user already answered your questions; propose tasks');
    const asked = await storeQuestions({ ...common, goalId: input.ceoGoalId }, body.questions);
    return { planId: asked.id, status: 'waiting', note: 'The user answers on a card. End here.' };
  }
  if (body.goal && input.ceoGoalId)
    throw new Error('This goal has no tasks yet; propose its tasks instead');
  const plan = body.goal
    ? await storeGoalPlan({ ...common, goal: body.goal })
    : await storePlan({
        ...common,
        source: 'ceo',
        startedBy: run.startedBy,
        goalId: input.ceoGoalId,
        ...planHires(
          body.hires,
          body.tasks!,
          body.hires.length ? await sql.begin(activeNames) : [],
        ),
      });
  return plan.status === 'confirmed'
    ? { planId: plan.id, status: 'created', note: 'The tasks were created and are starting.' }
    : {
        planId: plan.id,
        status: 'waiting',
        note: `The user must confirm the plan first${plan.reason ? ` (${plan.reason})` : ''}. ${cardPlace(run)}`,
      };
}

async function lockedPlan(tx: TransactionSql, id: string) {
  await lockWorkflows(tx);
  const [plan] = await tx`SELECT * FROM ceo_plans WHERE id=${id} FOR UPDATE`;
  if (!plan) throw new NotFoundError('Plan not found');
  return plan;
}

/**
 * Confirm card: the edited task list (default: the proposed one) becomes tasks, once; a goal plan
 * starts its batch, once (#156). Who confirms may have edited it, so the work is theirs (#272).
 */
export async function confirmPlan(id: string, raw: unknown, startedBy: Starter = null) {
  const { tasks, goal, hires } = confirmPlanSchema.parse(raw ?? {});
  let batchId: string | null = null;
  const confirmed = await sql.begin(async (tx) => {
    const plan = await lockedPlan(tx, id);
    if (plan.status === 'confirmed') return plan;
    if (plan.status !== 'proposed') throw new ConflictError(`The plan is already ${plan.status}`);
    if ((plan.questions as unknown[]).length) throw new ConflictError('Answer the questions first');
    if (plan.goal)
      batchId = await confirmGoalIn(
        tx,
        plan as Parameters<typeof confirmGoalIn>[1],
        goal ?? {},
        startedBy,
      );
    else {
      const chosen = withProject(tasks ?? (plan.tasks as PlanTask[]), plan.project_id);
      const shown = await withTaskInfo(tx, chosen);
      await confirmIn(tx, plan as unknown as ConfirmRow, shown, startedBy, hires);
    }
    return (await tx`SELECT * FROM ceo_plans WHERE id=${id}`)[0];
  });
  if (batchId) await advanceBatch(batchId);
  return confirmed;
}

export async function dismissPlan(id: string) {
  return sql.begin(async (tx) => {
    const plan = await lockedPlan(tx, id);
    if (plan.status === 'dismissed') return plan;
    if (!['proposed', 'blocked'].includes(plan.status))
      throw new ConflictError(`The plan is already ${plan.status}`);
    return (
      await tx`UPDATE ceo_plans SET status='dismissed', resolved_at=now() WHERE id=${id} RETURNING *`
    )[0];
  });
}

/**
 * Undo: cancels the plan's tasks whose run has not started (still queued) and returns the ones
 * that already ran, which stay. Cancelled tasks keep existing with no run. Repeating is a no-op.
 */
export async function undoPlan(id: string) {
  const { stop, started, cancelled } = await sql.begin(async (tx) => {
    const plan = await lockedPlan(tx, id);
    if (plan.status === 'undone') return { stop: [], started: [], cancelled: 0 };
    if (plan.status !== 'confirmed') throw new ConflictError(`The plan is ${plan.status}`);
    if (plan.goal) return { stop: [], ...(await undoGoalIn(tx, id, plan.batch_id)) };
    const stop: string[] = [];
    const started: string[] = [];
    for (const c of plan.created as Created[]) {
      if (c.skipped) continue;
      const [run] = c.runId ? await tx`SELECT status FROM runs WHERE id=${c.runId}` : [];
      if (run?.status !== 'queued') {
        started.push(c.taskId);
        continue;
      }
      if (c.instanceId) await cancelInstanceIn(tx, c.instanceId);
      stop.push(c.runId!);
    }
    await tx`UPDATE ceo_plans SET status='undone', resolved_at=now() WHERE id=${id}`;
    return { stop, started, cancelled: stop.length };
  });
  for (const runId of stop) await cancelRun(runId);
  return { cancelled, started };
}

async function cancelInstanceIn(tx: TransactionSql, instanceId: string) {
  await tx`UPDATE workflow_instances SET status='cancelled', updated_at=now()
    WHERE id=${instanceId} AND status IN ('running','waiting','escalated')`;
}

const plansWhere = (where: Fragment) =>
  sql`SELECT id, run_id AS "runId", source, project_id AS "projectId", message, summary, tasks, hires, questions, goal, batch_id AS "batchId", status,
    auto, reason, created, created_at AS "createdAt", resolved_at AS "resolvedAt"
    FROM ceo_plans WHERE ${where} ORDER BY created_at DESC LIMIT 100`;

export const listPlans = () => plansWhere(sql`true`);
/** The plans that wait for a person: Approvals shows them. */
export const waitingPlans = () => plansWhere(sql`status IN ('proposed', 'blocked')`);
/** The plans a chat's runs proposed; the thread shows each under its reply. */
export const conversationPlans = (id: string) =>
  plansWhere(sql`run_id IN (SELECT id FROM runs WHERE conversation_id=${id})`);
