type Row = Record<string, any>;
export type ToolKind =
  'search' | 'read' | 'edit' | 'command' | 'web' | 'browser' | 'agent' | 'other';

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
/** Playwright's tools, under whatever name their server was added: `mcp__x__browser_click`. */
const BROWSER_TOOL = /(^|__)browser_/;

export function kindOf(data: Row): ToolKind {
  const known = KINDS[data.name] ?? KINDS[data.kind] ?? KINDS[data.type];
  if (known) return known;
  return [data.name, data.tool].some((n) => BROWSER_TOOL.test(String(n ?? '')))
    ? 'browser'
    : 'other';
}
