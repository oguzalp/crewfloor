import { Router } from 'express';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { budgetInputSchema, budgetPolicySchema, budgetUpdateSchema } from '@crewfloor/shared';
import { db } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';
import { budgetLabel, listBudgets } from './budget-queries.js';

export const budgetRoutes = Router();
const id = (raw: string) => z.guid().parse(raw);

async function readPolicy() {
  const [row] = await db.select().from(s.settings).where(eq(s.settings.key, 'budget'));
  return budgetPolicySchema.parse(row?.value ?? {});
}

budgetRoutes.get('/budgets', async (_req, res) => {
  res.json(await listBudgets());
});
budgetRoutes.get('/budgets/policy', async (_req, res) => {
  res.json(await readPolicy());
});
budgetRoutes.put('/budgets/policy', async (req, res) => {
  const value = budgetPolicySchema.parse(req.body);
  await db
    .insert(s.settings)
    .values({ key: 'budget', value })
    .onConflictDoUpdate({ target: s.settings.key, set: { value } });
  res.json(value);
});
budgetRoutes.post('/budgets', async (req, res) => {
  const input = budgetInputSchema.parse(req.body);
  const row = await db.transaction(async (tx) => {
    if (!(await budgetLabel(tx, input.scope, input.scopeId)))
      throw new NotFoundError(`The ${input.scope} for this budget was not found`);
    const [created] = await tx.insert(s.budgets).values(input).onConflictDoNothing().returning();
    if (!created)
      throw new ConflictError(`This ${input.scope} already has a ${input.period} budget`);
    return created;
  });
  res.status(201).json(row);
});
budgetRoutes.patch('/budgets/:id', async (req, res) => {
  const [row] = await db
    .update(s.budgets)
    .set({ ...budgetUpdateSchema.parse(req.body), updatedAt: new Date() })
    .where(eq(s.budgets.id, id(req.params.id)))
    .returning();
  if (!row) throw new NotFoundError('Budget not found');
  res.json(row);
});
// Refused while a run holds money on it: its settlement would have nowhere to go.
budgetRoutes.delete('/budgets/:id', async (req, res) => {
  const budgetId = id(req.params.id);
  await db.transaction(async (tx) => {
    const [held] = await tx
      .select({ id: s.budgetReservations.id })
      .from(s.budgetReservations)
      .where(
        and(eq(s.budgetReservations.budgetId, budgetId), eq(s.budgetReservations.state, 'held')),
      )
      .limit(1);
    if (held) throw new ConflictError('A running run holds part of this budget; delete it later');
    const [row] = await tx
      .delete(s.budgets)
      .where(eq(s.budgets.id, budgetId))
      .returning({ id: s.budgets.id });
    if (!row) throw new NotFoundError('Budget not found');
  });
  res.json({ ok: true });
});
