import type { TransactionSql } from 'postgres';
import { z } from 'zod';
import {
  confirmPlanSchema,
  heldBy,
  launchSchema,
  planDecision,
  proposePlanSchema,
  type KillSwitch,
  type PlanFacts,
  type PlanTask,
} from '@crewfloor/shared';
import { sql } from './db.js';
import { NotFoundError } from './agents.js';
import { ConflictError, ForbiddenError } from './errors.js';
import { resolveLaunch } from './launch-agent.js';
import { targetAgent } from './platform-assign.js';
import type { PlatformRun } from './platform-token.js';
import { advanceBatch } from './batch-advance.js';
import { confirmGoalIn, storeGoalPlan, undoGoalIn } from './ceo-goals.js';
import { cancelRun } from './service.js';
import { loadKillSwitch, lockWorkflows, pickAgent } from './workflow-steps.js';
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
      WHERE id=${task.agentOrRole!} AND archived_at IS NULL`;
    targetFound = !!a;
    held = !!a && !!heldBy(ks, { agentId: a.id, departmentId: a.department_id });
  } else targetFound = !!(await pickAgent(tx, task.agentOrRole!, ks));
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
async function createTasks(tx: TransactionSql, tasks: Resolved[]) {
  const created: Created[] = [];
  for (const t of tasks) {
    const taskId = t.taskId ?? (await insertTask(tx, t));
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
      const inst = await startInstanceIn(tx, t.workflowId, taskId);
      created.push({
        taskId,
        runId: inst.currentRunId,
        instanceId: inst.id,
        workflowId: t.workflowId,
      });
      continue;
    }
    created.push({ taskId, runId: await queueRun(tx, t, taskId) });
  }
  return created;
}

const insertTask = async (tx: TransactionSql, t: Resolved) =>
  (await tx`INSERT INTO tasks(title,description) VALUES(${t.title},${t.brief}) RETURNING id`)[0]
    .id as string;

/** Why an existing task is left alone: an open workflow or a live run is already on it. */
async function busyReason(tx: TransactionSql, taskId: string) {
  const [inst] = await tx`SELECT 1 FROM workflow_instances WHERE task_id=${taskId}
    AND status IN ('running','waiting','escalated')`;
  if (inst) return 'already in an open workflow';
  const [run] = await tx`SELECT 1 FROM runs WHERE task_id=${taskId}
    AND status IN ('queued','dispatching','running','waiting_approval')`;
  return run ? 'already has a run' : null;
}

async function queueRun(tx: TransactionSql, t: Resolved, taskId: string) {
  const agentId = await targetAgent(tx, t.agentOrRole!);
  const prompt = t.taskId
    ? `${t.title}\n\nRead the full brief with read_task before you start.${t.brief ? `\n\n${t.brief}` : ''}`
    : t.brief
      ? `${t.title}\n\n${t.brief}`
      : t.title;
  const { launch, carry } = await resolveLaunch(
    tx,
    launchSchema.parse({ projectId: t.projectId, taskId, agentId, prompt }),
  );
  const input = { ...launch, ...carry, plannedBy: 'ceo' };
  const [run] = await tx`INSERT INTO runs(project_id,task_id,provider,prompt,input,agent_id)
    VALUES(${launch.projectId},${taskId},${launch.provider!},${launch.prompt},${tx.json(input)},${agentId}) RETURNING id`;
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
      if (!t.taskId) return t;
      const [row] = await tx`SELECT title, external_key, source_id FROM tasks WHERE id=${t.taskId}`;
      if (!row) return t;
      const info = { ...t, title: row.title, taskKey: row.external_key };
      const workflowId = t.workflowId ?? (await coveringWorkflow(tx, t.projectId, row.source_id));
      return workflowId ? { ...info, workflowId, agentOrRole: undefined } : info;
    }),
  );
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
    const decision =
      plan.source === 'direct'
        ? ({ auto: true } as const)
        : planDecision(await Promise.all(tasks.map((t) => facts(tx, t, ks))));
    const [row] =
      await tx`INSERT INTO ceo_plans(run_id,source,project_id,message,summary,tasks,auto,reason)
      VALUES(${plan.runId},${plan.source},${plan.projectId},${plan.message},${plan.summary},
        ${tx.json(tasks)},${decision.auto},${decision.auto ? null : decision.reason})
      ON CONFLICT (run_id) DO NOTHING RETURNING id`;
    if (!row) throw new ConflictError('This run already proposed a plan');
    if (decision.auto) await confirmIn(tx, row.id, tasks);
    return (await tx`SELECT * FROM ceo_plans WHERE id=${row.id}`)[0];
  });
}

async function confirmIn(tx: TransactionSql, id: string, tasks: Resolved[]) {
  const created = await createTasks(tx, tasks);
  await tx`UPDATE ceo_plans SET status='confirmed', tasks=${tx.json(tasks)}, created=${tx.json(created)},
    resolved_at=now() WHERE id=${id}`;
}

/** The platform tool `propose_plan`: only the CEO agent may call it. */
export async function proposePlan(run: PlatformRun, raw: unknown) {
  const body = proposePlanSchema.parse(raw);
  const [agent] = run.agentId ? await sql`SELECT role FROM agents WHERE id=${run.agentId}` : [];
  if (agent?.role !== 'ceo') throw new ForbiddenError('Only the CEO can propose a plan');
  const message = (run.input as { ceoMessage?: string }).ceoMessage ?? '';
  const common = { runId: run.id, projectId: run.projectId, message, summary: body.summary };
  const plan = body.goal
    ? await storeGoalPlan({ ...common, goal: body.goal })
    : await storePlan({ ...common, source: 'ceo', tasks: body.tasks! });
  return plan.status === 'confirmed'
    ? { planId: plan.id, status: 'created', note: 'The tasks were created and are starting.' }
    : {
        planId: plan.id,
        status: 'waiting',
        note: `The user must confirm the plan first${plan.reason ? ` (${plan.reason})` : ''}.`,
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
 * starts its batch, once (#156).
 */
export async function confirmPlan(id: string, raw: unknown) {
  const { tasks, goal } = confirmPlanSchema.parse(raw ?? {});
  let batchId: string | null = null;
  const confirmed = await sql.begin(async (tx) => {
    const plan = await lockedPlan(tx, id);
    if (plan.status === 'confirmed') return plan;
    if (plan.status !== 'proposed') throw new ConflictError(`The plan is already ${plan.status}`);
    if (plan.goal)
      batchId = await confirmGoalIn(tx, plan as Parameters<typeof confirmGoalIn>[1], goal ?? {});
    else {
      const chosen = withProject(tasks ?? (plan.tasks as PlanTask[]), plan.project_id);
      await confirmIn(tx, id, await withTaskInfo(tx, chosen));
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
    if (plan.status !== 'proposed') throw new ConflictError(`The plan is already ${plan.status}`);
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

export const listPlans = () =>
  sql`SELECT id, run_id AS "runId", source, project_id AS "projectId", message, summary, tasks, goal, batch_id AS "batchId", status,
    auto, reason, created, created_at AS "createdAt", resolved_at AS "resolvedAt"
    FROM ceo_plans ORDER BY created_at DESC LIMIT 100`;
