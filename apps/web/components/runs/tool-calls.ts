import { requestPreview, type RequestPreview } from '@crewfloor/shared';
import { toolPreview } from '../sessions/tool-preview';
import { isObject, plainJson, plainText } from './plain-text';

type Row = Record<string, any>;
export type ToolKind = 'search' | 'read' | 'edit' | 'command' | 'web' | 'agent' | 'other';
export type ToolState = 'running' | 'done' | 'failed' | 'unknown';
export type ToolCall = {
  id: string;
  kind: ToolKind;
  /** What it worked on: a path, a command, a query. */
  target: string;
  /** Files an edit touched. */
  files: string[];
  preview: RequestPreview | null;
  output: string;
  /** What a subagent wrote while this call ran it. */
  notes: string;
  /** `unknown`: the run ended and the call never reported a result. */
  state: ToolState;
  startedAt: string;
  endedAt: string | null;
};

const KINDS: Record<string, ToolKind> = {
  Bash: 'command',
  commandExecution: 'command',
  execute: 'command',
  Read: 'read',
  NotebookRead: 'read',
  read: 'read',
  Grep: 'search',
  Glob: 'search',
  LS: 'search',
  search: 'search',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  fileChange: 'edit',
  edit: 'edit',
  delete: 'edit',
  move: 'edit',
  WebFetch: 'web',
  WebSearch: 'web',
  webSearch: 'web',
  fetch: 'web',
  Task: 'agent',
  Agent: 'agent',
  collabAgentToolCall: 'agent',
  collabAgentSpawn: 'agent',
};
/** Codex items that are the conversation itself, not tools. */
const NOT_TOOLS = ['userMessage', 'agentMessage', 'reasoning'];
export const isTool = (data: Row) => !NOT_TOOLS.includes(data.type);

const str = (x: unknown) => (typeof x === 'string' ? x : '');
const firstLine = (text: string) => text.trim().split('\n')[0];

/** `mcp__github__create_issue` reads as `github: create issue`. */
export function toolName(raw: string) {
  const parts = raw.replace(/^mcp__/, '').split('__');
  const words = (x: string) => x.replaceAll('_', ' ');
  return parts.length > 1 ? `${words(parts[0])}: ${words(parts.slice(1).join(' '))}` : raw;
}

function details(data: Row, kind: ToolKind) {
  const input: Row = isObject(data.input) ? data.input : {};
  const name = str(data.name) || str(data.title) || str(data.type) || 'Tool';
  // Codex: one item carries the call and its result.
  if (data.type === 'commandExecution')
    return {
      target: str(data.command),
      preview: { kind: 'command', title: 'Command', body: str(data.command) } as RequestPreview,
    };
  if (data.type === 'fileChange') {
    const changes: Row[] = Array.isArray(data.changes) ? data.changes : [];
    const files = changes.map((c) => str(c.path)).filter(Boolean);
    const body = changes.map((c) => str(c.diff)).join('\n');
    return {
      target: files.join(', '),
      files,
      preview: { kind: 'diff', title: files.join(', '), body } as RequestPreview,
    };
  }
  if (data.type === 'mcpToolCall') {
    const body = plainText(data.arguments);
    const target = `${data.server}: ${str(data.tool).replaceAll('_', ' ')}`;
    return { target, preview: { kind: 'text', title: target, body } as RequestPreview };
  }
  const path = str(input.file_path) || str(input.notebook_path) || str(input.filePath);
  if (kind === 'command') {
    const body = str(input.command) || str(data.title);
    return { target: body, preview: { kind: 'command', title: name, body } as RequestPreview };
  }
  if (kind === 'edit') {
    const file = path || str(input.path) || str(data.title);
    const preview =
      data.name === 'Write'
        ? requestPreview({ toolName: 'Write', input })
        : ['Edit', 'MultiEdit'].includes(data.name)
          ? toolPreview(data.name, JSON.stringify(input))
          : ({ kind: 'text', title: file, body: plainText(input) } as RequestPreview);
    return { target: file, files: file ? [file] : [], preview };
  }
  if (kind === 'read') return { target: path || str(input.path) || str(data.title), preview: null };
  if (kind === 'search') {
    const where = str(input.path) ? ` in ${input.path}` : '';
    const what = str(input.pattern) || str(input.query) || str(data.title);
    return { target: what + where, preview: null };
  }
  if (kind === 'web')
    return {
      target: str(input.url) || str(input.query) || str(data.query) || str(data.title),
      preview: null,
    };
  const body = plainText(kind === 'agent' ? input.prompt || data.prompt : input);
  const target =
    kind === 'agent' ? str(input.description) || firstLine(str(data.prompt)) : toolName(name);
  return {
    target,
    preview: body ? ({ kind: 'text', title: target, body } as RequestPreview) : null,
  };
}

function output(data: Row, kind: ToolKind) {
  if (data.truncated) return 'The output was too large to keep.';
  const raw = data.error ?? data.result ?? data.output ?? data.aggregatedOutput;
  const text = plainText(raw);
  return kind === 'other' ? plainJson(text) : text;
}

const failed = (data: Row) =>
  data.isError === true ||
  ['failed', 'declined'].includes(data.status) ||
  (typeof data.exitCode === 'number' && data.exitCode !== 0);

/** A call from its first event; a runtime that reports only finished calls starts and ends here. */
export function startCall(data: Row, id: string, at: string): ToolCall {
  const kind = KINDS[data.name] ?? KINDS[data.kind] ?? KINDS[data.type] ?? 'other';
  const call: ToolCall = {
    id,
    kind,
    files: [],
    ...details(data, kind),
    output: '',
    notes: '',
    state: 'running',
    startedAt: at,
    endedAt: null,
  };
  return call;
}

export function finishCall(call: ToolCall, data: Row, at: string) {
  // Codex and ACP repeat the call with its result, sometimes with details the start did not have.
  if (data.type === 'fileChange' || (data.input !== undefined && !call.target)) {
    Object.assign(call, details(data, call.kind));
  }
  call.output = output(data, call.kind);
  call.state = failed(data) ? 'failed' : 'done';
  call.endedAt = at;
}
