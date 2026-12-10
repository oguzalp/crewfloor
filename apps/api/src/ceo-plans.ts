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
import { cancelRun } from './service.js';
import { loadKillSwitch, lockWorkflows, pickAgent } from './workflow-steps.js';
import { startInstanceIn } from './workflows.js';

type Created = { taskId: string; runId: string | null; instanceId?: string; workflowId?: string };
type Resolved = PlanTask & { projectId: string };

/** The task's project, and whether its target exists, is enabled and not paused (#51). */
async function facts(tx: TransactionSql, task: Resolved, ks: KillSwitch): Promise<PlanFacts> {
  const [project] =
    await tx`SELECT name, auto_confirm_plans, plan_task_limit FROM projects WHERE id=${task.projectId}`;
  if (!project) throw new NotFoundError('Project not found');
  let targetFound: boolean;
  let held = false;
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
  return {
    title: task.title,
    project: {
      name: project.name,
      autoConfirm: project.auto_confirm_plans,
      limit: project.plan_task_limit,
    },
    targetFound,
    held,
  };
}

const withProject = (tasks: PlanTask[], projectId: string): Resolved[] =>
  tasks.map((t) => ({ ...t, projectId: t.projectId ?? projectId }));

/** Creates the plan's tasks in `tx`: a queued run for an agent, or a started workflow instance. */
async function createTasks(tx: TransactionSql, tasks: Resolved[]) {
  const created: Created[] = [];
  for (const t of tasks) {
    const [task] =
      await tx`INSERT INTO tasks(title,description) VALUES(${t.title},${t.brief}) RETURNING id`;
    if (t.workflowId) {
      const inst = await startInstanceIn(tx, t.workflowId, task.id);
      created.push({
        taskId: task.id,
        runId: inst.currentRunId,
        instanceId: inst.id,
        workflowId: t.workflowId,
      });
      continue;
    }
    const agentId = await targetAgent(tx, t.agentOrRole!);
    const prompt = t.brief ? `${t.title}\n\n${t.brief}` : t.title;
    const { launch, carry } = await resolveLaunch(
      tx,
      launchSchema.parse({ projectId: t.projectId, taskId: task.id, agentId, prompt }),
    );
    const input = { ...launch, ...carry, plannedBy: 'ceo' };
    const [run] = await tx`INSERT INTO runs(project_id,task_id,provider,prompt,input,agent_id)
      VALUES(${launch.projectId},${task.id},${launch.provider!},${launch.prompt},${tx.json(input)},${agentId}) RETURNING id`;
    created.push({ taskId: task.id, runId: run.id });
  }
  return created;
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
    const tasks = withProject(plan.tasks, plan.projectId);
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
  const plan = await storePlan({
    runId: run.id,
    source: 'ceo',
    projectId: run.projectId,
    message,
    summary: body.summary,
    tasks: body.tasks,
  });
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

/** Confirm card: the edited task list (default: the proposed one) becomes tasks, once. */
export async function confirmPlan(id: string, raw: unknown) {
  const { tasks } = confirmPlanSchema.parse(raw ?? {});
  return sql.begin(async (tx) => {
    const plan = await lockedPlan(tx, id);
    if (plan.status === 'confirmed') return plan;
    if (plan.status !== 'proposed') throw new ConflictError(`The plan is already ${plan.status}`);
    await confirmIn(tx, id, withProject(tasks ?? (plan.tasks as PlanTask[]), plan.project_id));
    return (await tx`SELECT * FROM ceo_plans WHERE id=${id}`)[0];
  });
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
  const { stop, started } = await sql.begin(async (tx) => {
    const plan = await lockedPlan(tx, id);
    if (plan.status === 'undone') return { stop: [], started: [] };
    if (plan.status !== 'confirmed') throw new ConflictError(`The plan is ${plan.status}`);
    const stop: string[] = [];
    const started: string[] = [];
    for (const c of plan.created as Created[]) {
      const [run] = c.runId ? await tx`SELECT status FROM runs WHERE id=${c.runId}` : [];
      if (run?.status !== 'queued') {
        started.push(c.taskId);
        continue;
      }
      if (c.instanceId) await cancelInstanceIn(tx, c.instanceId);
      stop.push(c.runId!);
    }
    await tx`UPDATE ceo_plans SET status='undone', resolved_at=now() WHERE id=${id}`;
    return { stop, started };
  });
  for (const runId of stop) await cancelRun(runId);
  return { cancelled: stop.length, started };
}

async function cancelInstanceIn(tx: TransactionSql, instanceId: string) {
  await tx`UPDATE workflow_instances SET status='cancelled', updated_at=now()
    WHERE id=${instanceId} AND status IN ('running','waiting','escalated')`;
}

export const listPlans = () =>
  sql`SELECT id, run_id AS "runId", source, project_id AS "projectId", message, summary, tasks, status,
    auto, reason, created, created_at AS "createdAt", resolved_at AS "resolvedAt"
    FROM ceo_plans ORDER BY created_at DESC LIMIT 100`;
