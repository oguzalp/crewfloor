import { Router } from 'express';
import { z } from 'zod';
import type { TransactionSql } from 'postgres';
import { eq, getTableColumns, isNull, sql as dsql } from 'drizzle-orm';
import { goalSchema, goalUpdateSchema } from '@crewfloor/shared';
import { db, sql, type Tx } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';
import { lockWorkflows } from './workflow-steps.js';

/** Every goal with its progress: done tasks over all tasks linked to it (counts, no weighting). */
export function listGoals() {
  return db
    .select({
      ...getTableColumns(s.goals),
      taskCount: dsql<number>`count(${s.tasks.id})::int`,
      doneCount: dsql<number>`count(${s.tasks.id}) FILTER (WHERE ${s.tasks.status} = 'done')::int`,
    })
    .from(s.goals)
    .leftJoin(s.tasks, eq(s.tasks.goalId, s.goals.id))
    .groupBy(s.goals.id)
    .orderBy(s.goals.createdAt);
}

/** #154: the named project, else the only active one; a workspace with no project yet has none. */
async function goalProject(projectId?: string) {
  if (projectId) {
    const [row] = await db
      .select({ id: s.projects.id })
      .from(s.projects)
      .where(eq(s.projects.id, projectId));
    if (!row) throw new NotFoundError('Project not found');
    return projectId;
  }
  const projects = await db
    .select({ id: s.projects.id })
    .from(s.projects)
    .where(isNull(s.projects.archivedAt))
    .limit(2);
  if (projects.length > 1) throw new Error('Choose a project for this goal');
  return projects[0]?.id ?? null;
}

export async function createGoal(raw: unknown) {
  const input = goalSchema.parse(raw);
  const projectId = await goalProject(input.projectId);
  const [row] = await db
    .insert(s.goals)
    .values({ ...input, projectId })
    .returning();
  return row;
}

export async function updateGoal(id: string, raw: unknown) {
  const patch = goalUpdateSchema.parse(raw);
  if (patch.projectId) await moveGoal(id, await goalProject(patch.projectId));
  const [row] = await db.update(s.goals).set(patch).where(eq(s.goals.id, id)).returning();
  if (!row) throw new NotFoundError('Goal not found');
  return row;
}

/** A goal keeps its project while a batch works through it; that batch runs in the old project. */
async function moveGoal(id: string, projectId: string | null) {
  await sql.begin(async (tx) => {
    await lockWorkflows(tx);
    const [open] = await tx`SELECT 1 FROM batches WHERE status IN ('running','paused')
      AND filter->>'goalId'=${id} AND project_id IS DISTINCT FROM ${projectId}`;
    if (open) throw new ConflictError('A batch is running this goal; cancel it first');
    await tx`UPDATE goals SET project_id=${projectId} WHERE id=${id}`;
  });
}

/** #154: only an active goal runs, and only in its own project (if it has one yet). */
export async function assertGoalRuns(tx: TransactionSql, goalId: string, projectId: string) {
  const [goal] = await tx`SELECT status, project_id FROM goals WHERE id=${goalId} FOR UPDATE`;
  if (!goal) throw new NotFoundError('Goal not found');
  if (goal.status !== 'active') throw new ConflictError('Only an active goal can run');
  if (goal.project_id && goal.project_id !== projectId)
    throw new Error('The goal belongs to another project; pick its project');
}

/** Closes an active goal once it has tasks and every one on the board (or archived) is done. */
export async function closeFinishedGoal(tx: TransactionSql, goalId: string) {
  await tx`UPDATE goals SET status='done' WHERE id=${goalId} AND status='active'
    AND EXISTS (SELECT 1 FROM tasks WHERE goal_id=${goalId})
    AND NOT EXISTS (SELECT 1 FROM tasks WHERE goal_id=${goalId} AND status <> 'done')`;
}

/** The foreign key's ON DELETE SET NULL unlinks the goal's tasks; they are never deleted. */
export async function deleteGoal(id: string) {
  const [row] = await db.delete(s.goals).where(eq(s.goals.id, id)).returning({ id: s.goals.id });
  if (!row) throw new NotFoundError('Goal not found');
}

/** Refuses a link to a missing goal with a 404 instead of a foreign-key 500. */
export async function assertGoal(tx: Tx | typeof db, id: string) {
  const [row] = await tx.select({ id: s.goals.id }).from(s.goals).where(eq(s.goals.id, id));
  if (!row) throw new NotFoundError('Goal not found');
}

export const goalRoutes = Router();
const uuid = (raw: string) => z.guid().parse(raw);
goalRoutes.get('/goals', async (_req, res) => {
  res.json(await listGoals());
});
goalRoutes.post('/goals', async (req, res) => {
  res.status(201).json(await createGoal(req.body));
});
goalRoutes.patch('/goals/:id', async (req, res) => {
  res.json(await updateGoal(uuid(req.params.id), req.body));
});
goalRoutes.delete('/goals/:id', async (req, res) => {
  await deleteGoal(uuid(req.params.id));
  res.json({ ok: true });
});
