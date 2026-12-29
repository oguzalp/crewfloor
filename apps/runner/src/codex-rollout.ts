import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  capBytes,
  EXTERNAL_TEXT_MAX_BYTES,
  redact,
  type ExternalContentItem,
} from '@crewfloor/shared';
import type { TranscriptLine } from './transcript-tail.js';
import { codexUsage } from './codex-usage.js';

/*
 * Codex rollout JSONL (`$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl`) is not a stable
 * interface, so every field is optional and anything unknown is skipped. Shapes checked against
 * codex-rs `codex-protocol` (`RolloutLine {timestamp, type, payload}`, `ResponseItem`, `EventMsg`):
 * https://docs.rs/crate/codex-protocol/0.63.0/source/src/models.rs and
 * https://docs.rs/crate/toolpath-codex/0.5.0/source/src/types.rs
 * Prompts come from `event_msg.user_message` or a completed `UserMessage` item, not `response_item` user messages, which also
 * carry injected context (AGENTS.md, environment). `agent_message` / `agent_reasoning` events
 * repeat response items and are skipped.
 */
const optional = <T extends z.ZodTypeAny>(schema: T) => schema.optional().catch(undefined);
const id = optional(z.string().min(1).max(300));
const lineSchema = z.object({
  type: z.string(),
  timestamp: optional(z.string().datetime({ offset: true })),
  payload: z.object({ type: optional(z.string()) }).passthrough(),
});
type Payload = Record<string, unknown>;

const body = (text: string) => capBytes(String(redact(text)), EXTERNAL_TEXT_MAX_BYTES);
const str = (value: unknown) => (typeof value === 'string' ? value : undefined);
const name = (value: unknown, fallback: string) =>
  String(redact(str(value) || fallback)).slice(0, 100);

/** Text of `[{type, text}]` parts (message content, reasoning summary, tool output items). */
function partsText(parts: unknown, types: string[]) {
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p) => (types.includes(p?.type) ? (str(p.text) ?? '') : ''))
    .filter(Boolean)
    .join('\n\n');
}

function toolCall(p: Payload, toolName: string, input: unknown): ExternalContentItem {
  const callId = id.parse(p.call_id) ?? id.parse(p.id);
  const text = typeof input === 'string' ? input : JSON.stringify(input ?? null);
  return {
    kind: 'tool_call',
    toolName,
    ...(callId ? { toolUseId: callId, key: `tool_use:${callId}` } : {}),
    ...(text ? { text: body(text) } : {}),
  };
}

function toolResult(p: Payload): ExternalContentItem | null {
  const callId = id.parse(p.call_id);
  if (!callId) return null;
  const output = p.output;
  const text =
    typeof output === 'string'
      ? output
      : Array.isArray(output)
        ? partsText(output, ['input_text', 'output_text', 'text'])
        : output === undefined
          ? ''
          : JSON.stringify(output);
  const failed = (output as Payload | null)?.success === false;
  return {
    kind: 'tool_result',
    toolUseId: callId,
    key: `tool_result:${callId}`,
    ...(text ? { text: body(text) } : {}),
    ...(failed ? { data: { isError: true } } : {}),
  };
}

function responseItem(p: Payload): ExternalContentItem | null {
  if (p.type === 'message' && p.role === 'assistant') {
    const text = partsText(p.content, ['output_text', 'text']);
    return text ? { kind: 'assistant', text: body(text) } : null;
  }
  if (p.type === 'reasoning') {
    const text =
      partsText(p.summary, ['summary_text']) || partsText(p.content, ['reasoning_text', 'text']);
    return text ? { kind: 'thinking', text: body(text) } : null;
  }
  if (p.type === 'function_call') return toolCall(p, name(p.name, 'tool'), p.arguments);
  if (p.type === 'custom_tool_call') return toolCall(p, name(p.name, 'tool'), p.input);
  if (p.type === 'local_shell_call') return toolCall(p, 'local_shell', p.action);
  if (p.type === 'web_search_call') return toolCall(p, 'web_search', p.action);
  if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output')
    return toolResult(p);
  return null;
}

function eventItem(p: Payload): ExternalContentItem | null {
  // Newer Codex reports the prompt as a finished item instead (#242). Its other finished items
  // repeat response items and are skipped.
  if (p.type === 'item_completed') {
    const item = (p.item ?? {}) as Payload;
    const text = item.type === 'UserMessage' ? partsText(item.content, ['text']) : '';
    return text ? { kind: 'prompt', text: body(text) } : null;
  }
  // `kind` marked injected instructions in older versions; only plain prompts are the user's.
  if (p.type === 'user_message' && (p.kind === undefined || p.kind === 'plain')) {
    const text = str(p.message);
    return text ? { kind: 'prompt', text: body(text) } : null;
  }
  return null;
}

/** Items without a provider id get a key from the line itself, stable across re-reads. */
const lineKey = (raw: string) =>
  `line:${createHash('sha256').update(raw).digest('hex').slice(0, 32)}`;

function lineItems(type: string, p: Payload, raw: string): TranscriptLine | null {
  const model = str(p.model)?.slice(0, 100);
  if (type === 'session_meta' || type === 'turn_context')
    return model ? { items: [], model: String(redact(model)) } : null;
  if (type === 'event_msg' && p.type === 'token_count') return codexUsage(p, raw);
  if (type === 'compacted') {
    const text = str(p.message);
    return {
      items: [
        {
          kind: 'notice',
          data: { compact: true },
          key: lineKey(raw),
          ...(text ? { text: body(text) } : {}),
        },
      ],
    };
  }
  const item =
    type === 'response_item' ? responseItem(p) : type === 'event_msg' ? eventItem(p) : null;
  if (!item) return null;
  return { items: [{ ...item, key: item.key ?? lineKey(raw) }] };
}

/** Parses one rollout line; `null` for blank, malformed and unknown lines. Never throws. */
export function parseCodexLine(raw: string): TranscriptLine | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null; // A partial or corrupt line is skipped; the next one still parses.
  }
  const parsed = lineSchema.safeParse(json);
  if (!parsed.success) return null;
  const { type, timestamp, payload } = parsed.data;
  const result = lineItems(type, payload, raw);
  if (!result || !timestamp) return result;
  return { ...result, items: result.items.map((item) => ({ ...item, at: timestamp })) };
}
