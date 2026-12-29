import { z } from 'zod';

export const localProviders = ['claude', 'codex', 'cursor'] as const;
export const localProviderSchema = z.enum(localProviders);
export type LocalProvider = z.infer<typeof localProviderSchema>;

/**
 * How much of an external session the runner keeps (#236). `status` is the default and keeps
 * only metadata; `activity` adds prompts, tool input and results and final replies; `full` adds
 * the Claude transcript tail (#238) or Codex rollout tail (#239): assistant text, thinking, full
 * tool output and token usage. Cursor has no transcript, so `full` records like `activity`.
 */
export const captureLevels = ['status', 'activity', 'full'] as const;
export const captureLevelSchema = z.enum(captureLevels);
export type CaptureLevel = z.infer<typeof captureLevelSchema>;
export const localCaptureSchema = z.object({
  provider: localProviderSchema,
  level: captureLevelSchema,
});

/** `load-transcript` (#242): read one session's whole transcript file, asked for by a person. */
export const loadTranscriptCommandSchema = z.object({
  provider: z.enum(['claude', 'codex']),
  nativeId: z.string().min(1).max(300),
  /** The session's project folder, repeated on the events. */
  path: z.string().max(4096),
  /** The file a hook named; without it the runner looks the session id up. */
  transcriptPath: z.string().max(4096).optional(),
});
export type LoadTranscriptCommand = z.infer<typeof loadTranscriptCommandSchema>;
/** How the last load of a session ended, kept on `sessions.data.transcriptLoad`. */
export const transcriptLoadSchema = z.object({
  at: z.string().datetime({ offset: true }),
  error: z.string().max(300).optional(),
});

export const externalEventKinds = [
  'prompt',
  'assistant',
  'thinking',
  'tool_call',
  'tool_result',
  'notice',
] as const;
/** Text bodies are capped in UTF-8 bytes, so one event stays inside the runner's event limit. */
export const EXTERNAL_TEXT_MAX_BYTES = 32 * 1024;

const token = z.number().int().nonnegative().optional();
/** Item `data` keys the API sums as token counts (#48): they must be numbers, never text. */
export const externalTokenDataKeys = ['cacheReadTokens', 'cacheCreationTokens'] as const;
const itemData = z
  .record(z.string(), z.union([z.string().max(300), z.number().int().nonnegative(), z.boolean()]))
  .refine(
    (d) => externalTokenDataKeys.every((k) => d[k] === undefined || typeof d[k] === 'number'),
    {
      message: 'Token counts must be non-negative integers',
    },
  );

/** The fields of a `session` event the API files a session from (#48); other keys are kept. */
export const sessionObservationSchema = z.looseObject({
  provider: localProviderSchema,
  nativeId: z.string().min(1).max(300),
  parentId: z.string().min(1).max(300).nullish(),
  title: z.string().nullish(),
  path: z.string().max(4096).nullish(),
  status: z.string().max(50).nullish(),
  evidence: z.string().max(50).nullish(),
  /** Codex history: when the thread last changed, in Unix seconds. */
  updatedAt: z.number().nullish().catch(null),
});
/** One content item a session event carries to the API at activity or full level. */
export const externalContentItemSchema = z.object({
  kind: z.enum(externalEventKinds),
  // Characters, not bytes: the runner already capped bytes, and redaction may change length.
  text: z.string().max(EXTERNAL_TEXT_MAX_BYTES).optional(),
  toolName: z.string().max(100).optional(),
  toolUseId: z.string().max(300).optional(),
  data: itemData.optional(),
  inputTokens: token,
  outputTokens: token,
  /** Stable source key (#238): the API stores an item once per session and key. */
  key: z.string().min(1).max(400).optional(),
  /** When the provider recorded it; defaults to the event time. */
  at: z.string().datetime({ offset: true }).optional(),
});
export const externalContentSchema = z.array(externalContentItemSchema).max(20);
export type ExternalContentItem = z.infer<typeof externalContentItemSchema>;

/** A stored item as `GET /sessions/:id/events` returns it; `text` is null once trimmed. */
export type ExternalSessionEvent = {
  id: string;
  seq: number;
  at: string;
  kind: ExternalContentItem['kind'];
  toolName: string | null;
  toolUseId: string | null;
  text: string | null;
  data: Record<string, unknown>;
  inputTokens: number | null;
  outputTokens: number | null;
};

/**
 * Token usage of a session from its stored items: each provider message counts once (its
 * largest report), so per-block transcript lines that repeat one usage are not summed twice.
 */
export type ExternalSessionUsage = {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
};

/** Cuts `text` to at most `max` UTF-8 bytes without splitting a character. */
export function capBytes(text: string, max: number) {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= max) return text;
  return new TextDecoder().decode(bytes.subarray(0, max)).replace(/�$/, '');
}
