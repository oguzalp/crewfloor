import type { ToolCall } from './tool-calls';
import type { ToolKind } from './tool-kinds';

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const clip = (text: string, max = 80) => (text.length > max ? `${text.slice(0, max)}…` : text);
const line = (text: string) => text.trim().split('\n')[0];

function commands(calls: ToolCall[]) {
  const failed = calls.filter((c) => c.state === 'failed').length;
  const passed = calls.filter((c) => c.state === 'done').length;
  const ran = `ran ${plural(calls.length, 'command')}`;
  if (failed) return `${ran} (${calls.length === 1 ? 'failed' : `${failed} failed`})`;
  if (passed < calls.length || calls.length === 1) return ran;
  return `${ran} (${calls.length === 2 ? 'both' : 'all'} passed)`;
}

const phrases: Record<ToolKind, (calls: ToolCall[]) => string> = {
  search: () => 'searched the code',
  read: (c) => `read ${plural(new Set(c.map((x) => x.target)).size, 'file')}`,
  edit: (c) => `edited ${plural(new Set(c.flatMap((x) => x.files)).size || c.length, 'file')}`,
  command: commands,
  web: (c) => `looked up ${plural(c.length, 'web page')}`,
  browser: (c) => `used the browser ${c.length === 1 ? 'once' : `${c.length} times`}`,
  agent: (c) => `used ${plural(c.length, 'subagent')}`,
  other: (c) => `used ${plural(c.length, 'tool')}`,
};

/** A stretch of tool calls as one sentence: "Searched the code, read 4 files and edited 3 files". */
export function groupLabel(calls: ToolCall[]) {
  const kinds = [...new Set(calls.map((c) => c.kind))];
  const parts = kinds.map((k) => phrases[k](calls.filter((c) => c.kind === k)));
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const verbs: Record<ToolKind, string> = {
  search: 'Searched',
  read: 'Read',
  edit: 'Edited',
  command: 'Ran',
  web: 'Looked up',
  browser: 'Browser',
  agent: 'Subagent',
  other: 'Used',
};
const doing: Record<ToolKind, string> = {
  search: 'Searching',
  read: 'Reading',
  edit: 'Editing',
  command: 'Running',
  web: 'Looking up',
  browser: 'Using the browser:',
  agent: 'Waiting for the subagent',
  other: 'Using',
};
/** What the agent is in the middle of, for the spinner line. */
export const doingLabel = (call: ToolCall) => `${doing[call.kind]} ${clip(line(call.target))}…`;

/** A path without the run's own folder in front, which says nothing to the reader. */
export function shortTarget(target: string, root?: string | null) {
  const text = line(target);
  return root && text.includes(root) ? text.replaceAll(root + '/', '').replaceAll(root, '.') : text;
}

/** The time between two moments, or '' under a second. */
export function took(from: string, to: string | null) {
  const s = to ? Math.round((Date.parse(to) - Date.parse(from)) / 1000) : 0;
  if (s < 1) return '';
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
