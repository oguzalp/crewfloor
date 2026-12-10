import { and, asc, eq, gte, inArray, isNull } from 'drizzle-orm';
import { db } from './db.js';
import * as s from './schema.js';
import { MAX_ATTEMPTS } from './task-comments.js';
import { syncTaskSourceNow } from './task-source-config.js';

const givenUp = and(isNull(s.taskOutbox.doneAt), gte(s.taskOutbox.attempts, MAX_ATTEMPTS));

/** The task's changes the tracker never accepted. Comment bodies are left out. */
export async function failedPushes(taskId: string) {
  const rows = await db
    .select()
    .from(s.taskOutbox)
    .where(and(eq(s.taskOutbox.taskId, taskId), givenUp))
    .orderBy(asc(s.taskOutbox.createdAt));
  return rows.map((r) => ({
    id: r.id,
    op: r.op,
    status: r.op === 'status' ? (r.payload as { status: string }).status : null,
    error: r.lastError,
  }));
}

/**
 * Gives the failed pushes of one task or one source five new attempts and syncs at once. Every
 * adapter writes a comment or link once per key, so a retry cannot post it twice.
 */
export async function retryPushes(by: { taskId: string } | { sourceId: string }) {
  const tasks = await db
    .select({ id: s.tasks.id, sourceId: s.tasks.sourceId })
    .from(s.tasks)
    .innerJoin(s.taskOutbox, and(eq(s.taskOutbox.taskId, s.tasks.id), givenUp))
    .where('taskId' in by ? eq(s.tasks.id, by.taskId) : eq(s.tasks.sourceId, by.sourceId));
  if (!tasks.length) return { retried: 0 };
  const rows = await db
    .update(s.taskOutbox)
    .set({ attempts: 0, lastError: null })
    .where(
      and(
        inArray(
          s.taskOutbox.taskId,
          tasks.map((t) => t.id),
        ),
        givenUp,
      ),
    )
    .returning({ id: s.taskOutbox.id });
  await syncTaskSourceNow(tasks[0].sourceId!);
  return { retried: rows.length };
}
