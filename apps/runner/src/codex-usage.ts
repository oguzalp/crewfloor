import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { TranscriptLine } from './transcript-tail.js';

const count = z.number().int().nonnegative().optional().catch(undefined);
const usageSchema = z.object({
  input_tokens: count,
  cached_input_tokens: count,
  output_tokens: count,
  total_tokens: count,
});
const infoSchema = z.object({
  total_token_usage: usageSchema.optional().catch(undefined),
  last_token_usage: usageSchema.optional().catch(undefined),
  model_context_window: count,
});

/**
 * One `token_count` event: the usage of the latest model call (`last_token_usage`) as a hidden
 * notice item (`data.usage`), since the rollout writes it after the items of that call. Codex
 * counts cached tokens inside input, so they move to `cacheReadTokens` like the managed Codex
 * adapter does. Codex repeats an event with the same totals; the key built from the cumulative
 * totals lets the API store it once. Context size is the input of that call.
 */
export function codexUsage(payload: Record<string, unknown>, raw: string): TranscriptLine | null {
  const info = infoSchema.safeParse(payload.info);
  if (!info.success) return null;
  const { total_token_usage: total, last_token_usage: last, model_context_window } = info.data;
  const window = model_context_window !== undefined ? { contextWindow: model_context_window } : {};
  if (!last || (last.input_tokens === undefined && last.output_tokens === undefined))
    return Object.keys(window).length ? { items: [], ...window } : null;
  const cached = Math.min(last.cached_input_tokens ?? 0, last.input_tokens ?? 0);
  const totals = total
    ? `${total.total_tokens ?? ''}:${total.input_tokens ?? ''}:${total.output_tokens ?? ''}`
    : createHash('sha256').update(raw).digest('hex').slice(0, 32);
  const key = `usage:${totals}`;
  return {
    items: [
      {
        kind: 'notice',
        key,
        data: { usage: true, messageId: key, cacheReadTokens: cached, cacheCreationTokens: 0 },
        ...(last.input_tokens !== undefined ? { inputTokens: last.input_tokens - cached } : {}),
        ...(last.output_tokens !== undefined ? { outputTokens: last.output_tokens } : {}),
      },
    ],
    ...(last.input_tokens !== undefined ? { contextTokens: last.input_tokens } : {}),
    ...window,
  };
}
