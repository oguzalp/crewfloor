import { z } from 'zod';

/** Think levels a chat message may ask for; absent or null = the agent's own level (#122). */
export const chatEffortSchema = z.enum(['low', 'medium', 'high']).nullable().optional();

const message = {
  prompt: z.string().trim().min(1).max(60000),
  // Empty or absent = the agent's model.
  model: z.string().trim().max(200).optional(),
  effort: chatEffortSchema,
};
export const conversationMessageSchema = z.object(message).strict();
export const startConversationSchema = z
  .object({ agentId: z.guid(), projectId: z.guid(), ...message })
  .strict();
export const conversationPatchSchema = z
  .object({ title: z.string().trim().min(1).max(200).optional(), archived: z.boolean().optional() })
  .strict()
  .refine((x) => x.title !== undefined || x.archived !== undefined, 'Nothing to change');
export const conversationListQuerySchema = z.object({
  agentId: z.guid().optional(),
  archived: z
    .enum(['true', 'false'])
    .default('false')
    .transform((x) => x === 'true'),
});
/** #224: a message kept on a run until it ends; `id` becomes the follow-up run's id. */
export type QueuedMessage = {
  runId: string;
  id: string;
  prompt: string;
  /** Why it was not sent when the run completed. */
  error: string | null;
};
export type ConversationMessage = z.infer<typeof conversationMessageSchema>;

/** One earlier exchange as the OpenRouter loop replays it; tool calls are never replayed. */
export type HistoryMessage = { role: 'user' | 'assistant'; content: string };
export const HISTORY_MAX_TURNS = 20;
export const HISTORY_MAX_CHARS = 60_000;

/**
 * Earlier turns (oldest first) as chat messages: the newest 20 turns within 60,000 characters,
 * dropping the oldest first. A turn without a reply (failed, cancelled) keeps only its prompt.
 */
export function conversationHistory(turns: { prompt: string; reply: string | null }[]) {
  const kept: HistoryMessage[][] = [];
  let chars = 0;
  for (const turn of turns.slice(-HISTORY_MAX_TURNS).reverse()) {
    const messages: HistoryMessage[] = [{ role: 'user', content: turn.prompt }];
    if (turn.reply) messages.push({ role: 'assistant', content: turn.reply });
    const size = messages.reduce((sum, m) => sum + m.content.length, 0);
    if (chars + size > HISTORY_MAX_CHARS) break;
    chars += size;
    kept.unshift(messages);
  }
  return kept.flat();
}
