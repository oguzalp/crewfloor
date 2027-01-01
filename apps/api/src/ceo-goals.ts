import type { TransactionSql } from 'postgres';
import { batchCreateSchema, planGoalSchema, type PlanGoal } from '@crewfloor/shared';
import { sql } from './db.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';
import type { Starter } from './own-sign-in.js';
import { replaceWaiting } from './ceo-plans.js';
import { createBatchIn, moveBatchIn, previewBatch } from './batches.js';

/** `ceo_plans.goal` (#156): what the confirm card shows and confirming runs. */
type StoredGoal = PlanGoal & { title: string };
type GoalPlan = { id: string; project_id: string; goal: StoredGoal };

/** The active goals for the CEO's context, and how to run one; empty when there are none. */
export async function goalContext() {
  const goals = await sql<
    { id: string; title: string; project: string | null; done: number; total: number }[]
  >`SELECT g.id, g.title, p.name AS project,
      (SELECT count(*)::int FROM tasks t WHERE t.goal_id = g.id AND t.status = 'done') AS done,
      (SELECT count(*)::int FROM tasks t WHERE t.goal_id = g.id) AS total
    FROM goals g LEFT JOIN projects p ON p.id = g.project_id
    WHERE g.status = 'active' ORDER BY g.created_at DESC LIMIT 30`;
  if (!goals.length) return null;
  // Here and not in the agent's instructions: those are the user's to edit once the CEO exists.
  return [
    'Active goals (to run or finish a whole goal, call propose_plan with goal_id and no tasks; add',
    'goal_workflow_id when the user names a workflow or one of the project clearly fits. If it is',
    'not clear which goal is meant, propose nothing and ask):',
    ...goals.map(
      (g) =>
        `- "${g.title}" goal_id ${g.id}${g.project ? `, project ${g.project}` : ''}, ${g.done}/${g.total} tasks done`,
    ),
  ].join('\n');
}

/** The proposed workflow if it runs in the project, else the project's only enabled one. */
async function goalWorkflow(tx: TransactionSql, projectId: string, proposed?: string | null) {
  const rows = await tx<{ id: string }[]>`SELECT id FROM workflows
    WHERE enabled AND single_agent_id IS NULL AND project_id=${projectId}`;
  if (rows.some((w) => w.id === proposed)) return proposed!;
  return rows.length === 1 ? rows[0].id : null;
}

/**
 * Stores a goal plan. It always waits for the confirm card, whatever the project allows for task
 * plans: one goal can start many paid runs.
 */
export async function storeGoalPlan(plan: {
  runId: string | null;
  projectId: string;
  message: string;
  summary: string;
  goal: PlanGoal;
}) {
  return sql.begin(async (tx) => {
    const [goal] = await tx`SELECT title, project_id FROM goals WHERE id=${plan.goal.goalId}`;
    if (!goal) throw new NotFoundError('Goal not found');
    // The goal's own project, even when the message was sent from another one.
    const projectId = (goal.project_id as string | null) ?? plan.projectId;
    const stored: StoredGoal = {
      ...plan.goal,
      title: goal.title,
      workflowId: await goalWorkflow(tx, projectId, plan.goal.workflowId),
    };
    const [row] =
      await tx`INSERT INTO ceo_plans(run_id,source,project_id,message,summary,tasks,goal,reason)
      VALUES(${plan.runId},'ceo',${projectId},${plan.message},${plan.summary},'[]',
        ${tx.json(stored)},'a goal run always asks first')
      ON CONFLICT (run_id) DO NOTHING RETURNING *`;
    if (!row) throw new ConflictError('This run already proposed a plan');
    await replaceWaiting(tx, row.id);
    return row;
  });
}

const batchInput = (plan: GoalPlan, goal: StoredGoal) => {
  if (!goal.workflowId) throw new Error('Choose a workflow for this goal');
  const batch = batchCreateSchema.parse({
    name: `Goal ${goal.title}`.slice(0, 100),
    projectId: plan.project_id,
    workflowId: goal.workflowId,
    maxParallel: goal.maxParallel,
    filter: { goalId: goal.goalId },
  });
  return { ...batch, workflowId: goal.workflowId };
};

/** What confirming would run now with this workflow, and what it would skip; writes nothing. */
export async function previewGoalPlan(id: string, workflowId: string) {
  const [plan] = await sql<GoalPlan[]>`SELECT id, project_id, goal FROM ceo_plans WHERE id=${id}
    AND goal IS NOT NULL`;
  if (!plan) throw new NotFoundError('Plan not found');
  return previewBatch(batchInput(plan, { ...plan.goal, workflowId }));
}

/**
 * Confirming: creates and starts the goal's batch and settles the plan, all in `tx`. The caller
 * advances the returned batch after the commit; if that fails, the worker does within a minute.
 */
export async function confirmGoalIn(
  tx: TransactionSql,
  plan: GoalPlan,
  edits: Partial<PlanGoal>,
  startedBy: Starter,
) {
  const goal: StoredGoal = {
    ...plan.goal,
    ...planGoalSchema.parse({
      goalId: plan.goal.goalId,
      workflowId: edits.workflowId ?? plan.goal.workflowId,
      maxParallel: edits.maxParallel ?? plan.goal.maxParallel,
    }),
  };
  const { id } = await createBatchIn(tx, batchInput(plan, goal));
  await moveBatchIn(tx, id, 'start', startedBy);
  await tx`UPDATE ceo_plans SET status='confirmed', goal=${tx.json(goal)}, batch_id=${id},
    resolved_at=now() WHERE id=${plan.id}`;
  return id;
}

/** Undo: cancels the goal's batch. Tasks not started stay on the board; started ones finish. */
export async function undoGoalIn(tx: TransactionSql, planId: string, batchId: string | null) {
  const [batch] = batchId ? await tx`SELECT status FROM batches WHERE id=${batchId}` : [];
  if (!batch || !['running', 'paused'].includes(batch.status))
    throw new ConflictError('The batch of this goal has already ended');
  const items = await tx<{ taskId: string; status: string }[]>`
    SELECT task_id AS "taskId", status FROM batch_items WHERE batch_id=${batchId}`;
  await moveBatchIn(tx, batchId!, 'cancel');
  await tx`UPDATE ceo_plans SET status='undone', resolved_at=now() WHERE id=${planId}`;
  return {
    cancelled: items.filter((x) => x.status === 'pending').length,
    started: items
      .filter((x) => ['running', 'waiting', 'escalated'].includes(x.status))
      .map((x) => x.taskId),
  };
}
