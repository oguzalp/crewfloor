import path from 'node:path';
import {
  capBytes,
  EXTERNAL_TEXT_MAX_BYTES,
  redact,
  type ExternalContentItem,
} from '@crewfloor/shared';

// Fields the content item carries as small metadata; values are short provider identifiers.
const metaFields: Record<string, string> = {
  prompt_id: 'promptId',
  permission_mode: 'permissionMode',
  turn_id: 'turnId',
  generation_id: 'generationId',
};

const str = (value: unknown) =>
  typeof value === 'string' ? value : value === undefined ? undefined : JSON.stringify(value);

function body(value: unknown) {
  const text = str(value);
  return text ? capBytes(String(redact(text)), EXTERNAL_TEXT_MAX_BYTES) : undefined;
}

function short(value: unknown, max: number) {
  return typeof value === 'string' && value ? String(redact(value)).slice(0, max) : undefined;
}

/** Which item a hook event yields; `null` when the event carries no content worth storing. */
function itemFor(
  kind: string,
  d: Record<string, unknown>,
): Pick<ExternalContentItem, 'kind' | 'text'> | null {
  if (kind === 'userpromptsubmit' || kind === 'beforesubmitprompt')
    return { kind: 'prompt', text: body(d.prompt) };
  if (kind === 'pretooluse') return { kind: 'tool_call', text: body(d.tool_input) };
  if (kind === 'posttooluse')
    return { kind: 'tool_result', text: body(d.tool_response ?? d.tool_output) };
  if (kind === 'posttoolusefailure') return { kind: 'tool_result', text: body(d.error) };
  if (kind === 'permissionrequest') return { kind: 'notice', text: body(d.tool_input) };
  if (['stop', 'subagentstop', 'afteragentresponse'].includes(kind))
    return { kind: 'assistant', text: body(d.last_assistant_message ?? d.text) };
  if (kind === 'stopfailure' && d.error !== undefined)
    return { kind: 'notice', text: body(d.error) };
  return null;
}

/**
 * The same stable key the transcript tail gives these items (#238), so the API stores a tool call,
 * its result or a prompt once even when both the hook and the transcript report it.
 */
function keyFor(kind: string, toolUseId?: string, promptId?: string) {
  if (toolUseId && kind === 'tool_call') return { key: `tool_use:${toolUseId}` };
  if (toolUseId && kind === 'tool_result') return { key: `tool_result:${toolUseId}` };
  if (promptId && kind === 'prompt') return { key: `prompt:${promptId}` };
  return {};
}

function transcriptPath(value: unknown) {
  return typeof value === 'string' &&
    value.length <= 4096 &&
    path.isAbsolute(value) &&
    !value.includes('\0')
    ? value
    : undefined;
}

/**
 * Activity-level content of one normalized hook event: at most one item, redacted, the text
 * capped at 32 KB. The transcript path is kept for the transcript tail (#238), never read here.
 */
export function hookContent(kind: string, d: Record<string, unknown>) {
  const item = itemFor(kind, d);
  const data = Object.fromEntries(
    Object.entries(metaFields)
      .map(([from, to]) => [to, short(d[from], 300)] as const)
      .filter((entry): entry is readonly [string, string] => entry[1] !== undefined),
  );
  const toolName = short(d.tool_name, 100);
  const toolUseId = short(d.tool_use_id, 300);
  const content: ExternalContentItem[] =
    item && (item.text || item.kind === 'tool_call' || item.kind === 'notice')
      ? [
          {
            kind: item.kind,
            ...(item.text ? { text: item.text } : {}),
            ...(toolName && item.kind !== 'prompt' && item.kind !== 'assistant'
              ? { toolName }
              : {}),
            ...(toolUseId ? { toolUseId } : {}),
            ...(Object.keys(data).length ? { data } : {}),
            ...keyFor(item.kind, toolUseId, data.promptId),
          },
        ]
      : [];
  const transcript = transcriptPath(d.transcript_path);
  return {
    ...(content.length ? { content } : {}),
    ...(transcript ? { transcriptPath: transcript } : {}),
  };
}
