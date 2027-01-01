import { redact, reviewSchema, reviewText, type ChangesSentTo } from '@crewfloor/shared';
import { NotFoundError } from './agents.js';
import { continueRun } from './continue-run.js';
import { sql } from './db.js';
import { ConflictError } from './errors.js';
import type { Starter } from './own-sign-in.js';
import { runToContinue } from './run-to-continue.js';
import { postComment } from './task-comments.js';
import { CONTINUABLE_REASONS } from './workflows.js';

const reviewPrompt = (text: string) =>
  `The user reviewed your changes and left the notes below. A note names the file and the lines as ` +
  `they were when your last run ended; when lines have moved since, look for the quoted code.\n\n` +
  `${text}\n\nAddress every note, then say briefly what you did for each one.`;

/** The newest run of a run's session. An older one shows a diff the files no longer match (#177). */
export async function newestOfSession(sessionId: string | null) {
  if (!sessionId) return null;
  const [row] = await sql<{ id: string }[]>`SELECT id FROM runs
    WHERE session_id=${sessionId} OR input->>'sessionId'=${sessionId}
    ORDER BY created_at DESC LIMIT 1`;
  return row?.id ?? null;
}

/**
 * #177: sends the notes on a run's diff to its agent as one continuation of the session. When the
 * session cannot take them now, they become one comment on the task and `reason` says why; without a
 * task they are not kept here. `key` is the continuation's id, so a repeat returns the same run.
 */
export async function sendReview(
  id: string,
  raw: unknown,
  key: string,
  startedBy: Starter = null,
): Promise<{ sentTo: ChangesSentTo; runId?: string; reason?: string }> {
  const review = reviewSchema.parse(raw);
  const [run] = await sql`SELECT task_id AS "taskId", session_id AS "sessionId", status
    FROM runs WHERE id=${id}`;
  if (!run) throw new NotFoundError('Run not found');
  const sent = async () => {
    const [done] = await sql`SELECT id FROM runs WHERE id=${key}
      AND input->>'sessionId'=${run.sessionId}`;
    return done ? { sentTo: 'run' as const, runId: key } : null;
  };
  const repeat = await sent();
  if (repeat) return repeat;
  const newest = await newestOfSession(run.sessionId);
  if (newest && newest !== id) {
    // A repeat that raced the first request finds its run here.
    const raced = await sent();
    if (raced) return raced;
    throw new ConflictError('The agent has worked on these files since; review its newest run');
  }

  const text = reviewText(review);
  let reason: string;
  try {
    const to = await sql.begin((tx) =>
      runToContinue(tx, { taskId: run.taskId, runId: id }, CONTINUABLE_REASONS),
    );
    if ('runId' in to) {
      const next = await continueRun(to.runId, reviewPrompt(text), key, startedBy);
      return { sentTo: 'run', runId: next.id };
    }
    const raced = await sent();
    if (raced) return raced;
    reason = to.reason;
  } catch (e) {
    reason = redact(e instanceof Error ? e.message : String(e)).slice(0, 500);
  }
  if (!run.taskId) return { sentTo: 'none', reason };
  await postComment(run.taskId, { id: key, body: `Review of a run's changes:\n\n${text}` });
  return { sentTo: 'comment', reason };
}
