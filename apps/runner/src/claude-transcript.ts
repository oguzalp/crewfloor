import { z } from 'zod';
import {
  capBytes,
  EXTERNAL_TEXT_MAX_BYTES,
  redact,
  type ExternalContentItem,
} from '@crewfloor/shared';
import type { TranscriptLine } from './transcript-tail.js';

/*
 * Claude Code's transcript JSONL is undocumented and changes between versions, so every field is
 * optional and a malformed value drops only that field. Shapes checked against public write-ups:
 * https://lin-guanguo.github.io/llm-memory-research/agent-cli/claude-session-file-schema/ and
 * https://frederick-douglas-pearce.github.io/blog/2026/inside-the-subagent-trace-file/
 * One API response is written as one line per content block sharing `message.id`, each line
 * repeating the usage, so usage is tagged with `messageId` and counted once per message by the API.
 */
const optional = <T extends z.ZodTypeAny>(schema: T) => schema.optional().catch(undefined);
const id = optional(z.string().min(1).max(300));
const count = optional(z.number().int().nonnegative());
const block = z.object({ type: z.string() }).passthrough();
const lineSchema = z.object({
  type: z.string(),
  uuid: id,
  timestamp: optional(z.string().datetime({ offset: true })),
  isSidechain: optional(z.boolean()),
  isMeta: optional(z.boolean()),
  isCompactSummary: optional(z.boolean()),
  isApiErrorMessage: optional(z.boolean()),
  agentId: id,
  promptId: id,
  message: optional(
    z.object({
      id,
      model: optional(z.string().max(100)),
      content: z.union([z.string(), z.array(block)]),
      usage: optional(
        z.object({
          input_tokens: count,
          output_tokens: count,
          cache_read_input_tokens: count,
          cache_creation_input_tokens: count,
        }),
      ),
    }),
  ),
});
type Line = z.infer<typeof lineSchema>;
type Block = z.infer<typeof block>;

const body = (text: string) => capBytes(String(redact(text)), EXTERNAL_TEXT_MAX_BYTES);
const str = (value: unknown) => (typeof value === 'string' ? value : undefined);

function blockText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => (b?.type === 'text' ? (str(b.text) ?? '') : b?.type === 'image' ? '[image]' : ''))
    .filter(Boolean)
    .join('\n\n');
}

function userItems(line: Line, content: string | Block[]): ExternalContentItem[] {
  const promptKey = line.promptId ? `prompt:${line.promptId}` : line.uuid && `${line.uuid}:0`;
  if (typeof content === 'string')
    return content ? [{ kind: 'prompt', text: body(content), key: promptKey || undefined }] : [];
  const items: ExternalContentItem[] = [];
  const prompt = blockText(content.filter((b) => b.type !== 'tool_result'));
  if (prompt) items.push({ kind: 'prompt', text: body(prompt), key: promptKey || undefined });
  for (const b of content) {
    const toolUseId = id.parse(b.tool_use_id);
    if (b.type !== 'tool_result' || !toolUseId) continue;
    const text = blockText(b.content);
    items.push({
      kind: 'tool_result',
      toolUseId,
      key: `tool_result:${toolUseId}`,
      ...(text ? { text: body(text) } : {}),
      ...(b.is_error === true ? { data: { isError: true } } : {}),
    });
  }
  return items;
}

function assistantItem(b: Block, key: string | undefined): ExternalContentItem | null {
  const at = key ? { key } : {};
  if (b.type === 'text' && str(b.text))
    return { kind: 'assistant', text: body(b.text as string), ...at };
  // Redacted thinking arrives as an empty `thinking` with only a signature: nothing to show.
  if (b.type === 'thinking' && str(b.thinking))
    return { kind: 'thinking', text: body(b.thinking as string), ...at };
  const toolUseId = id.parse(b.id);
  if (b.type !== 'tool_use' || !toolUseId) return null;
  return {
    kind: 'tool_call',
    toolUseId,
    key: `tool_use:${toolUseId}`,
    toolName: String(redact(str(b.name) ?? 'tool')).slice(0, 100),
    ...(b.input !== undefined ? { text: body(JSON.stringify(b.input)) } : {}),
  };
}

function assistantItems(line: Line, content: string | Block[]) {
  const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : content;
  const items: ExternalContentItem[] = [];
  blocks.forEach((b, i) => {
    const item = assistantItem(b, line.uuid && `${line.uuid}:${i}`);
    if (!item) return;
    items.push(
      line.isApiErrorMessage && item.kind === 'assistant' ? { ...item, kind: 'notice' } : item,
    );
  });
  const usage = line.message?.usage;
  const reported = usage?.input_tokens !== undefined || usage?.output_tokens !== undefined;
  if (!items.length || !usage || !reported) return { items };
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheCreation = usage.cache_creation_input_tokens ?? 0;
  const data = {
    ...items[0].data,
    ...(line.message?.id ? { messageId: line.message.id } : {}),
    cacheReadTokens: cacheRead,
    cacheCreationTokens: cacheCreation,
  };
  items[0] = {
    ...items[0],
    ...(usage.input_tokens !== undefined ? { inputTokens: usage.input_tokens } : {}),
    ...(usage.output_tokens !== undefined ? { outputTokens: usage.output_tokens } : {}),
    data,
  };
  if (usage.input_tokens === undefined) return { items };
  return { items, contextTokens: usage.input_tokens + cacheRead + cacheCreation };
}

/** Parses one JSONL line; `null` for blank, malformed, meta and unknown lines. Never throws. */
export function parseClaudeLine(raw: string): TranscriptLine | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null; // A partial or corrupt line is skipped; the next one still parses.
  }
  const parsed = lineSchema.safeParse(json);
  if (!parsed.success) return null;
  const line = parsed.data;
  const content = line.message?.content;
  if (line.isMeta || content === undefined) return null;
  let result: Omit<TranscriptLine, 'agentId'>;
  if (line.type === 'user' && line.isCompactSummary)
    result = {
      items: [
        {
          kind: 'notice',
          text: body(blockText(content)),
          data: { compact: true },
          ...(line.uuid ? { key: `${line.uuid}:0` } : {}),
        },
      ],
    };
  else if (line.type === 'user') result = { items: userItems(line, content) };
  else if (line.type === 'assistant') {
    const model = line.message?.model;
    result = {
      ...assistantItems(line, content),
      ...(model && !model.startsWith('<') ? { model } : {}),
    };
  } else return null;
  const at = line.timestamp ? { at: line.timestamp } : {};
  result.items = result.items.map((item) => ({ ...item, ...at }));
  if (!line.isSidechain) return result;
  if (line.agentId) return { ...result, agentId: line.agentId };
  return {
    ...result,
    unattributed: true,
    items: result.items.map((item) => ({ ...item, data: { ...item.data, sidechain: true } })),
  };
}
