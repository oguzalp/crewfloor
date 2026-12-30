import { describe, it, expect } from 'vitest';
import { mcpServerSchema } from '../packages/shared/src/index';
import {
  accessSummary,
  formatTools,
  formToBody,
  missingRefs,
  needsSetup,
  officeServers,
  parseTools,
  serverToForm,
  toggleTool,
  transportSummary,
  type McpServerRow,
} from '../apps/web/components/mcp/mcp-format';

const row = (patch: Partial<McpServerRow> = {}): McpServerRow => ({
  id: crypto.randomUUID(),
  name: 'github',
  transport: 'stdio',
  command: 'npx',
  args: ['-y', '@modelcontextprotocol/server-github'],
  url: null,
  envRefs: { GITHUB_TOKEN: 'GITHUB_TOKEN' },
  headerRefs: {},
  bearerTokenRef: null,
  enabled: true,
  source: 'manual',
  health: 'unknown',
  tools: null,
  checkedAt: null,
  lastError: null,
  access: { agents: [], departments: [] },
  ...patch,
});

describe('officeServers', () => {
  it('leaves out servers that are off and keeps the health of the others', () => {
    const servers = [
      row({ name: 'github', health: 'ok' }),
      row({ name: 'slack', health: 'ok', enabled: false }),
      row({ name: 'linear', health: 'error' }),
    ];
    expect(officeServers(servers)).toEqual([
      { name: 'github', health: 'ok' },
      { name: 'linear', health: 'error' },
    ]);
  });
});

describe('transportSummary', () => {
  it('shows the stdio command', () => {
    expect(transportSummary(row())).toBe('stdio · npx');
  });
  it('shows the HTTP host and which refs are set', () => {
    const http = row({
      transport: 'http',
      command: null,
      url: 'https://api.example.com/mcp',
      bearerTokenRef: 'API_TOKEN',
      headerRefs: { 'X-Team': 'TEAM_ID' },
    });
    expect(transportSummary(http)).toBe('HTTP · api.example.com · token ref · headers');
  });
  it('shows only the transport for a placeholder', () => {
    expect(transportSummary(row({ command: null }))).toBe('stdio');
  });
});

describe('accessSummary', () => {
  it('lists departments before agents', () => {
    const access = {
      agents: [{ agentId: '1', name: 'Devon', tools: null }],
      departments: [{ departmentId: '2', name: 'Engineering', tools: ['create_pr'] }],
    };
    expect(accessSummary(access)).toBe('Engineering, Devon');
  });
  it('says when nobody has access', () => {
    expect(accessSummary({ agents: [], departments: [] })).toBe('No access yet');
  });
});

describe('needsSetup', () => {
  it('flags a migrated placeholder only', () => {
    expect(needsSetup(row({ source: 'migrated', command: null }))).toBe(true);
    expect(needsSetup(row({ source: 'migrated' }))).toBe(false);
    expect(needsSetup(row({ command: null }))).toBe(false);
  });
});

describe('tool lists', () => {
  it('treats empty text as all tools and de-duplicates names', () => {
    expect(parseTools(' , ')).toBeNull();
    expect(parseTools('create_pr, list_issues,create_pr')).toEqual(['create_pr', 'list_issues']);
    expect(formatTools(null)).toBe('');
    expect(formatTools(['a', 'b'])).toBe('a, b');
  });
});

describe('form round trip', () => {
  it('turns a stdio server back into a valid body', () => {
    const body = formToBody(serverToForm(row()));
    expect(mcpServerSchema.parse(body)).toMatchObject({
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      envRefs: { GITHUB_TOKEN: 'GITHUB_TOKEN' },
    });
  });
  it('clears the fields of the other transport and blank ref rows', () => {
    const form = {
      ...serverToForm(row()),
      transport: 'http' as const,
      url: 'https://api.example.com/mcp',
      headerRefs: [['X-Team', 'TEAM_ID'] as [string, string], ['', '']],
    };
    expect(formToBody(form)).toMatchObject({
      command: null,
      args: [],
      envRefs: {},
      headerRefs: { 'X-Team': 'TEAM_ID' },
      bearerTokenRef: null,
    });
  });
});

describe('missingRefs', () => {
  it('lists refs the runner reported unset, once, and ignores unknown ones', () => {
    const s = row({
      envRefs: { A: 'TOKEN', B: 'TOKEN', C: 'SET' },
      bearerTokenRef: 'BEARER',
      headerRefs: { 'X-Key': 'UNKNOWN' },
    });
    expect(missingRefs(s, { TOKEN: false, SET: true, BEARER: false })).toEqual(['TOKEN', 'BEARER']);
    expect(missingRefs(s, undefined)).toEqual([]);
  });
});

describe('toggleTool', () => {
  it('adds and removes one tool in the comma-separated list', () => {
    expect(toggleTool('', 'search')).toBe('search');
    expect(toggleTool('search', 'fetch')).toBe('search, fetch');
    expect(toggleTool('search, fetch', 'search')).toBe('fetch');
  });
});
