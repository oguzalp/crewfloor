import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { terminal } from '@crewfloor/shared';
import { db } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';
import { sendMessage } from './conversations.js';
import type { Starter } from './own-sign-in.js';
import { enqueueRun } from './service.js';

const stepInput = z.object({ workflowInstanceId: z.guid() }).passthrough();
const chatInput = z
  .object({ model: z.string().optional(), effort: z.enum(['low', 'medium', 'high']).nullish() })
  .passthrough();

/**
 * "Retry in a new worktree" for a finished run. A chat run is re-sent as a message, so it stays in
 * its conversation and continues the conversation's session. A workflow step run is refused: the
 * workflow owns its retries (the inbox item, or Run again), and a loose copy would not advance it.
 */
export async function retryRun(id: string, key: string, startedBy: Starter = null) {
  const [run] = await db.select().from(s.runs).where(eq(s.runs.id, id));
  if (!run) throw new NotFoundError('Run not found');
  if (!terminal(run.status)) throw new Error('Only a finished run can be retried');
  if (stepInput.safeParse(run.input).success)
    throw new ConflictError(
      'This run is a workflow step; retry it from its inbox item or with Run again on the workflow',
    );
  if (run.conversationId) {
    const { model, effort } = chatInput.parse(run.input);
    return sendMessage(
      run.conversationId,
      { prompt: run.prompt, ...(model ? { model } : {}), ...(effort ? { effort } : {}) },
      key,
      startedBy,
    );
  }
  return enqueueRun(run.input, key, {}, startedBy);
}
