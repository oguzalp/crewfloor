import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { redact } from '@crewfloor/shared';
import type { ExternalToolArgs } from '@crewfloor/shared/external-mcp';
import { db } from '../../db.js';
import * as s from '../../schema.js';
import { NotFoundError } from '../../agents.js';
import { ConflictError } from '../../errors.js';
import { createTask as insertTask } from '../../tasks.js';
import { setLocalDependencies } from '../../task-dependencies.js';
import { enqueueOutbox, patchTask } from '../../task-sources.js';
import type { McpToken } from '../server.js';
import { getTask } from './work.js';

/** A `request_id` that came back with other arguments, or for another tool: nothing is done. */
export const reusedRequest = () =>
  new ConflictError('This request_id was already used for a different call; send a new one');

const sameIds = (a: (string | null)[], b: string[]) =>
  a.length === b.length && [...a].sort().join() === [...new Set(b)].sort().join();

/** The task and its dependencies in one transaction; `request_id` is the task id. */
export async function createTask(a: ExternalToolArgs<'create_task'>) {
  const created = await db.transaction(async (tx) => {
    const row = await insertTask(
      tx,
      { title: a.title, description: a.description, goalId: a.goal_id },
      { id: a.request_id, parentId: a.parent_task_id },
    );
    if (row && a.depends_on.length)
      await setLocalDependencies(tx, row.id, [...new Set(a.depends_on)]);
    return !!row;
  });
  // getTask() spreads a postgres row, so its own fields lose their static type.
  const task: Awaited<ReturnType<typeof getTask>> & Record<string, unknown> = await getTask({
    task_id: a.request_id,
  });
  const same =
    task.title === a.title &&
    task.description === (a.description ?? '') &&
    task.goal_id === (a.goal_id ?? null) &&
    task.parent_task_id === (a.parent_task_id ?? null) &&
    sameIds(
      task.dependencies.map((d) => d.task_id),
      a.depends_on,
    );
  if (!created && !same) throw reusedRequest();
  return task;
}

/** PATCH /tasks/:id: a tracker keeps its title and description; the same edit again is a no-op. */
export async function updateTask({ task_id, goal_id, ...rest }: ExternalToolArgs<'update_task'>) {
  await patchTask(task_id, { ...rest, ...(goal_id !== undefined && { goalId: goal_id }) });
  return getTask({ task_id });
}

/** A comment on the task (shown by get_task); a tracker task also queues it for the tracker. */
export async function commentTask(a: ExternalToolArgs<'comment_task'>, token: McpToken) {
  const key = `mcp:comment:${a.request_id}`;
  const text = redact(a.text) as string;
  await db.transaction(async (tx) => {
    const [task] = await tx
      .select({ id: s.tasks.id })
      .from(s.tasks)
      .where(eq(s.tasks.id, a.task_id));
    if (!task) throw new NotFoundError('Task not found');
    const data = { kind: 'comment', taskId: a.task_id, author: token.name, text };
    const added = await tx
      .insert(s.events)
      .values({ id: randomUUID(), runId: null, sourceId: key, sequence: 0, type: 'message', data })
      .onConflictDoNothing()
      .returning({ id: s.events.id });
    if (!added.length) {
      const [first] = await tx
        .select({ data: s.events.data })
        .from(s.events)
        .where(and(eq(s.events.sourceId, key), eq(s.events.sequence, 0)));
      const old = first?.data as { taskId?: string; text?: string } | undefined;
      if (old?.taskId !== a.task_id || old.text !== text) throw reusedRequest();
      return;
    }
    const body = redact(`**${token.name}** (Crewfloor): ${a.text}`);
    await enqueueOutbox(tx, a.task_id, 'comment', { body }, key);
  });
  return { ok: true, task_id: a.task_id };
}
