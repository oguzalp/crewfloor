import { describe, it, expect } from 'vitest';
import {
  agentSchema,
  agentTemplates,
  connectionSchema,
  defaultPermissions,
  launchSchema,
  mcpAccessSchema,
  mcpServerSchema,
  modelAllowed,
  parseAgentUpdate,
  permissionsSchema,
  runtimeCatalog,
  runtimeDefaults,
  subagentSchema,
} from '../packages/shared/src/index';

const agent = (extra: Record<string, unknown> = {}) => ({
  name: 'Dev',
  runtime: 'claude',
  ...extra,
});
const errors = (raw: unknown) => {
  const result = agentSchema.safeParse(raw);
  return result.success ? [] : result.error.issues.map((x) => x.message);
};

describe('runtime catalog', () => {
  it('accepts any well-formed id, listed or not (#103)', () => {
    expect(modelAllowed('claude', 'sonnet')).toBe(true);
    expect(modelAllowed('claude', '')).toBe(true);
    expect(modelAllowed('claude', 'claude-next-7')).toBe(true);
    expect(modelAllowed('codex', 'gpt-7-new')).toBe(true);
    expect(modelAllowed('codex', '')).toBe(true);
    expect(modelAllowed('openrouter', 'anthropic/claude-sonnet')).toBe(true);
    expect(modelAllowed('openrouter', 'meta-llama/llama-3.1-8b-instruct:free')).toBe(true);
    expect(modelAllowed('openrouter', '')).toBe(false);
    expect(modelAllowed('claude', 'two words')).toBe(false);
    expect(modelAllowed('openrouter', 'x'.repeat(201))).toBe(false);
    expect(runtimeCatalog.openrouter.models).toEqual(['openrouter/auto']);
  });
});

describe('agent contracts', () => {
  it('fills defaults for a minimal agent', () => {
    expect(agentSchema.parse(agent())).toMatchObject({
      role: 'Agent',
      model: '',
      permissions: defaultPermissions,
      budgetWarnPct: 80,
      subagents: [],
      skillIds: [],
      mcpGrants: [],
    });
  });
  it('rejects unknown runtimes, malformed model ids and off-list efforts', () => {
    expect(errors(agent({ runtime: 'gemini' })).length).toBeGreaterThan(0);
    expect(errors(agent({ model: 'gpt 5.5' }))).toContain(
      'Model "gpt 5.5" is not available for claude',
    );
    expect(errors(agent({ effort: 'minimal' }))).toContain(
      'Effort "minimal" is not available for claude',
    );
    expect(errors(agent({ runtime: 'openrouter', model: 'any/model' }))).toEqual([]);
    expect(
      errors(agent({ subagents: [{ slug: 'explorer', description: 'Looks', model: 'gpt 5.5' }] })),
    ).toContain('Subagent model "gpt 5.5" is not available for claude');
  });
  it('rejects negative budgets and a run cap above the monthly budget', () => {
    expect(errors(agent({ budgetMonthlyUsd: -1 }))).toContain('Budgets cannot be negative');
    expect(errors(agent({ budgetMonthlyUsd: 10, runCapUsd: 11 }))).toContain(
      'The run cap cannot exceed the monthly budget',
    );
    expect(errors(agent({ budgetMonthlyUsd: 10, runCapUsd: 10 }))).toEqual([]);
  });
  it('rejects duplicate nested entries and unknown permission keys', () => {
    const sub = { slug: 'explorer', description: 'Looks around' };
    expect(errors(agent({ subagents: [sub, sub] }))).toContain('Subagent slugs must be unique');
    const serverId = crypto.randomUUID();
    expect(errors(agent({ mcpGrants: [{ serverId }, { serverId }] }))).toContain(
      'MCP servers must be unique',
    );
    expect(errors(agent({ mcpGrants: [{ server: 'github' }] })).length).toBeGreaterThan(0);
    expect(permissionsSchema.safeParse({ ...defaultPermissions, deploy: 'allow' }).success).toBe(
      false,
    );
    expect(permissionsSchema.safeParse({ ...defaultPermissions, push: 'maybe' }).success).toBe(
      false,
    );
    expect(subagentSchema.safeParse({ slug: 'Bad Slug', description: 'x' }).success).toBe(false);
  });
});

describe('agent updates', () => {
  const stored = agent({ model: 'claude-legacy', effort: 'turbo', subagents: [] });
  it('keeps off-catalog stored values when the patch leaves them alone', () => {
    expect(parseAgentUpdate(stored, { name: 'Renamed' })).toMatchObject({
      name: 'Renamed',
      model: 'claude-legacy',
      effort: 'turbo',
    });
  });
  it('still checks values the patch sets, other refinements and a runtime change', () => {
    expect(() => parseAgentUpdate(stored, { model: 'gpt 5.5' })).toThrow('not available');
    expect(() => parseAgentUpdate(stored, { budgetMonthlyUsd: 1, runCapUsd: 2 })).toThrow(
      'run cap',
    );
    expect(() => parseAgentUpdate(stored, { runtime: 'codex' })).toThrow('not available');
    expect(parseAgentUpdate(stored, { model: 'opus', effort: 'high' })).toMatchObject({
      model: 'opus',
    });
  });
});

describe('editor seed data and name rule', () => {
  it('parses every template and runtime default through the agent contract', () => {
    for (const [key, t] of Object.entries(agentTemplates)) {
      const parsed = agentSchema.safeParse({ ...t.fields, name: 'Dummy' });
      expect(parsed.success, key).toBe(true);
      expect(t.fields.permissions).toEqual(runtimeDefaults[t.fields.runtime].permissions);
    }
    for (const [runtime, d] of Object.entries(runtimeDefaults)) {
      expect(permissionsSchema.parse(d.permissions)).toEqual(d.permissions);
      const acpAgent = runtime === 'acp' ? 'opencode' : null;
      expect(errors(agent({ runtime, acpAgent, model: d.model }))).toEqual([]);
    }
    expect(runtimeDefaults.codex.permissions.external).toBe('deny');
    expect(runtimeDefaults.openrouter.permissions).toMatchObject({ write: 'deny', bash: 'deny' });
  });
  it('limits names to 16 characters as a custom issue that untouched legacy names survive', () => {
    const result = agentSchema.safeParse(agent({ name: 'x'.repeat(17) }));
    expect(result.success).toBe(false);
    expect(result.error!.issues).toEqual([
      expect.objectContaining({ code: 'custom', path: ['name'] }),
    ]);
    expect(errors(agent({ name: 'x'.repeat(16) }))).toEqual([]);
    const legacy = agent({ name: 'Thoughtful code reviewer' });
    expect(parseAgentUpdate(legacy, { role: 'Reviewer' }).name).toBe('Thoughtful code reviewer');
    expect(() => parseAgentUpdate(legacy, { name: 'Still far too long a name' })).toThrow('16');
  });
});

describe('connection contracts', () => {
  const key = (credentialRef: unknown) =>
    connectionSchema.safeParse({ name: 'Key', kind: 'anthropic_key', credentialRef });
  it('accepts host env var names and rejects control-plane or malformed ones', () => {
    expect(key('ANTHROPIC_API_KEY').success).toBe(true);
    for (const ref of ['APP_TOKEN', 'RUNNER_TOKEN', 'DATABASE_URL', 'TEST_DATABASE_URL'])
      expect(key(ref).success).toBe(false);
    for (const ref of ['lowercase', '1ABC', 'sk-ant-secret', 'A'.repeat(65), null])
      expect(key(ref).success).toBe(false);
  });
  it('keeps local sign-in connections without a reference', () => {
    expect(connectionSchema.safeParse({ name: 'Local', kind: 'claude_local_login' }).success).toBe(
      true,
    );
    expect(
      connectionSchema.safeParse({ name: 'Local', kind: 'codex_local_login', credentialRef: 'X' })
        .success,
    ).toBe(false);
  });
});

describe('launch contract', () => {
  const base = { projectId: crypto.randomUUID(), prompt: 'Do it' };
  it('needs a provider unless an agent or preset decides it', () => {
    expect(launchSchema.safeParse(base).success).toBe(false);
    expect(launchSchema.safeParse({ ...base, provider: 'codex' }).success).toBe(true);
    expect(launchSchema.safeParse({ ...base, agentId: crypto.randomUUID() }).success).toBe(true);
  });
});

describe('MCP registry contracts', () => {
  const issues = (raw: unknown) => {
    const result = mcpServerSchema.safeParse(raw);
    return result.success ? [] : result.error.issues.map((x) => x.message);
  };
  it('accepts complete stdio and http servers with refs only', () => {
    expect(
      mcpServerSchema.parse({
        name: 'github',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-github'],
        envRefs: { GITHUB_PERSONAL_ACCESS_TOKEN: 'GITHUB_TOKEN' },
      }),
    ).toMatchObject({ transport: 'stdio', enabled: true, headerRefs: {}, bearerTokenRef: null });
    expect(
      issues({
        name: 'docs_v2',
        transport: 'http',
        url: 'https://mcp.example.com/mcp',
        headerRefs: { 'X-Api-Key': 'DOCS_KEY' },
        bearerTokenRef: 'DOCS_TOKEN',
      }),
    ).toEqual([]);
  });
  it('rejects incomplete servers, bad names and anything that is not a variable name', () => {
    expect(issues({ name: 'github' })).toContain('A stdio server needs a command');
    expect(issues({ name: 'docs', transport: 'http' })).toContain('An HTTP server needs a URL');
    expect(issues({ name: 'my__server', command: 'x' })).toContain(
      'Server names cannot contain "__"',
    );
    expect(issues({ name: 'GitHub', command: 'x' }).length).toBeGreaterThan(0);
    expect(issues({ name: 'docs', transport: 'http', url: 'ftp://x.example' })).toContain(
      'Use an http or https URL',
    );
    const ref = (envRefs: unknown) => issues({ name: 'gh', command: 'x', envRefs });
    expect(ref({ TOKEN: 'ghp_literalSecretValue' }).length).toBeGreaterThan(0);
    expect(ref({ TOKEN: 'lower_case' }).length).toBeGreaterThan(0);
    expect(ref({ TOKEN: 'APP_TOKEN' })).toContain(
      'Crewfloor control-plane variables cannot be used',
    );
    expect(ref({ 'bad name': 'GITHUB_TOKEN' }).length).toBeGreaterThan(0);
    expect(
      issues({ name: 'gh', command: 'x', headerRefs: { Authorization: 'Bearer abc' } }).length,
    ).toBeGreaterThan(0);
    expect(issues({ name: 'gh', command: 'x', bearerTokenRef: 'sk-123' }).length).toBeGreaterThan(
      0,
    );
  });
  it('requires unique agents and departments in an access list', () => {
    const agentId = crypto.randomUUID();
    expect(mcpAccessSchema.parse({})).toEqual({ agents: [], departments: [] });
    expect(
      mcpAccessSchema.safeParse({ agents: [{ agentId }, { agentId, tools: ['x'] }] }).success,
    ).toBe(false);
  });
});
