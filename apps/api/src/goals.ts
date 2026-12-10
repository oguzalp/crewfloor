import { Router } from 'express';
import { z } from 'zod';
import { eq, getTableColumns, sql as dsql } from 'drizzle-orm';
import { goalSchema, goalUpdateSchema } from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';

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

export async function createGoal(raw: unknown) {
  const [row] = await db.insert(s.goals).values(goalSchema.parse(raw)).returning();
  return row;
}

export async function updateGoal(id: string, raw: unknown) {
  const [row] = await db
    .update(s.goals)
    .set(goalUpdateSchema.parse(raw))
    .where(eq(s.goals.id, id))
    .returning();
  if (!row) throw new NotFoundError('Goal not found');
  return row;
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
