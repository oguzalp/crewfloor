import { eq } from 'drizzle-orm';
import { taskSchema } from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { assertGoal } from './goals.js';

/**
 * A local task (POST /tasks and the external `create_task`). With a caller-chosen `id` that already
 * exists, nothing is written and undefined comes back; the caller decides what a repeat means.
 */
export async function createTask(
  tx: Tx | typeof db,
  raw: unknown,
  extra: { id?: string; parentId?: string } = {},
) {
  const input = taskSchema.parse(raw);
  if (input.goalId) await assertGoal(tx, input.goalId);
  if (extra.parentId) {
    const [parent] = await tx
      .select({ id: s.tasks.id })
      .from(s.tasks)
      .where(eq(s.tasks.id, extra.parentId));
    if (!parent) throw new NotFoundError('Parent task not found');
  }
  const [row] = await tx
    .insert(s.tasks)
    .values({ ...input, ...extra })
    .onConflictDoNothing({ target: s.tasks.id })
    .returning();
  return row;
}
