import { describe, expect, it } from 'vitest';
import {
  agentFieldsSchema,
  doctorFindings,
  doctorThresholds,
  parseAgentUpdate,
  type DoctorAgent,
  type DoctorRun,
  type DoctorSnapshot,
} from '../packages/shared/src/index';

const t = doctorThresholds();
const agent = (over: Partial<DoctorAgent> = {}): DoctorAgent => ({
  id: 'a1',
  name: 'Dev',
  runtime: 'claude',
  model: 'sonnet',
  effort: 'medium',
  instructionsChars: 100,
  runCapUsd: 2,
  budgetMonthlyUsd: null,
  toolSearch: null,
  mcp: [],
  skills: [],
  subagents: [],
  runs: [],
  ...over,
});
const snap = (over: Partial<DoctorAgent> = {}, rest: Partial<DoctorSnapshot> = {}) => ({
  agents: [agent(over)],
  departmentPlugins: [],
  projectFiles: [],
  ...rest,
});
const run = (s: DoctorSnapshot) => doctorFindings(s, t);
const ids = (s: DoctorSnapshot) => run(s).map((f) => f.ruleId);
const tools = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`);

describe('doctor rules (#145)', () => {
  it('a clean agent has no findings', () => {
    expect(run(snap())).toEqual([]);
  });

  it('mcp-tool-load counts grants, not unknown servers, and respects tool search', () => {
    const mcp = [
      { server: 'a', tools: tools(30), serverTools: 50, own: true },
      { server: 'b', tools: null, serverTools: 11, own: true },
      { server: 'c', tools: null, serverTools: null, own: true },
    ];
    const [f] = run(snap({ mcp, toolSearch: 'off' }));
    expect(f).toMatchObject({ ruleId: 'mcp-tool-load', severity: 'warn', agentId: 'a1' });
    expect(f.evidence).toEqual({ tools: 41, servers: 3, unknownServers: 1, threshold: 40 });
    expect(f.fix).toMatchObject({ kind: 'manual' });
    expect((f.fix as { steps: string[] }).steps[0]).toContain('tool search to On');
    expect(ids(snap({ mcp, toolSearch: 'auto' }))).toEqual([]);
    expect(
      ids(
        snap({
          mcp: mcp.slice(0, 1).concat({ ...mcp[1], serverTools: 10, own: true }),
          toolSearch: 'off',
        }),
      ),
    ).toEqual([]);
    // Codex has no tool search: the count alone decides, and the steps do not offer it.
    const [codex] = run(snap({ runtime: 'codex', mcp, toolSearch: null }));
    expect((codex.fix as { steps: string[] }).steps).toHaveLength(1);
  });

  it('mcp-grant-all fires above the server tool count', () => {
    const grant = (n: number) => [{ server: 'gh', tools: null, serverTools: n }];
    expect(ids(snap({ mcp: grant(20) }))).toEqual([]);
    const [f] = run(snap({ mcp: grant(21) }));
    expect(f).toMatchObject({ ruleId: 'mcp-grant-all', severity: 'info' });
    expect(f.evidence).toEqual({ server: 'gh', serverTools: 21, threshold: 20 });
    expect(
      ids(snap({ mcp: [{ server: 'x', tools: null, serverTools: null, own: true }] })),
    ).toEqual([]);
  });

  it('instructions-long fires above 8,000 characters', () => {
    expect(ids(snap({ instructionsChars: 8000 }))).toEqual([]);
    const [f] = run(snap({ instructionsChars: 8001 }));
    expect(f).toMatchObject({ ruleId: 'instructions-long', severity: 'warn' });
    expect(f.evidence).toEqual({ characters: 8001, threshold: 8000 });
  });

  it('skill-description-long shows the description', () => {
    const skill = (n: number) => [{ slug: 'review', description: 'x'.repeat(n), assigned: true }];
    expect(ids(snap({ skills: skill(300) }))).toEqual([]);
    const [f] = run(snap({ skills: skill(301) }));
    expect(f.evidence).toMatchObject({ skill: 'review', characters: 301, threshold: 300 });
    expect(f.evidence.description).toBe('x'.repeat(301));
  });

  it('effort-max-default fires for xhigh, max and ultra with a patch the editor accepts', () => {
    expect(ids(snap({ effort: 'high' }))).toEqual([]);
    expect(ids(snap({ effort: null }))).toEqual([]);
    for (const effort of ['xhigh', 'max']) {
      const [f] = run(snap({ effort }));
      expect(f).toMatchObject({ ruleId: 'effort-max-default', evidence: { effort } });
      expect(f.fix).toEqual({ kind: 'patch', patch: { effort: 'high' } });
    }
    expect(ids(snap({ runtime: 'codex', effort: 'ultra' }))).toEqual(['effort-max-default']);
    const current = agentFieldsSchema.parse({ name: 'Dev', runtime: 'claude', effort: 'max' });
    expect(parseAgentUpdate(current, { effort: 'high' }).effort).toBe('high');
    const codex = agentFieldsSchema.parse({ name: 'Dev', runtime: 'codex', effort: 'ultra' });
    expect(parseAgentUpdate(codex, { effort: 'high' }).effort).toBe('high');
  });

  it('heavy-subagent fires for an inheriting read-only subagent on Opus or Fable, Claude only', () => {
    const sub = (over = {}) => [{ slug: 'scout', model: null, tools: ['Read', 'Grep'], ...over }];
    const [f] = run(snap({ model: 'opus', subagents: sub() }));
    expect(f).toMatchObject({ ruleId: 'heavy-subagent', severity: 'info' });
    expect(f.evidence).toEqual({ subagent: 'scout', model: 'opus', tools: 2 });
    expect(f.fix).toEqual({ kind: 'subagent-model', slug: 'scout', model: 'haiku' });
    expect(ids(snap({ model: 'claude-fable-5-2', subagents: sub() }))).toEqual(['heavy-subagent']);
    expect(ids(snap({ model: 'sonnet', subagents: sub() }))).toEqual([]);
    expect(ids(snap({ model: '', subagents: sub() }))).toEqual([]);
    expect(ids(snap({ model: 'opus', subagents: sub({ model: 'haiku' }) }))).toEqual([]);
    expect(ids(snap({ model: 'opus', subagents: sub({ tools: ['Read', 'Bash'] }) }))).toEqual([]);
    expect(ids(snap({ model: 'opus', subagents: sub({ tools: null }) }))).toEqual([]);
    expect(ids(snap({ runtime: 'codex', model: 'opus', subagents: sub() }))).toEqual([]);
  });

  it('no-run-cap fires without a run cap and without a monthly budget', () => {
    expect(ids(snap({ runCapUsd: null, budgetMonthlyUsd: 50 }))).toEqual([]);
    const [f] = run(snap({ runCapUsd: null }));
    expect(f).toMatchObject({ ruleId: 'no-run-cap', severity: 'info' });
  });

  it('heavy-plugin-wide fires above five agents in a department', () => {
    const plugin = (agents: number) => ({
      departmentPlugins: [{ plugin: 'lsp', department: 'Eng', agents }],
    });
    expect(ids(snap({}, plugin(5)))).toEqual([]);
    const [f] = run(snap({}, plugin(6)));
    expect(f).toMatchObject({ ruleId: 'heavy-plugin-wide', severity: 'info' });
    expect(f.agentId).toBeUndefined();
    expect(f.evidence).toEqual({ plugin: 'lsp', department: 'Eng', agents: 6, threshold: 5 });
  });

  it('sorts warnings first, then by agent, and takes threshold overrides', () => {
    const s = {
      agents: [
        agent({ id: 'b', name: 'Bea', runCapUsd: null }),
        agent({ id: 'a', name: 'Al', effort: 'max', runCapUsd: null }),
      ],
      departmentPlugins: [],
      projectFiles: [],
    };
    expect(run(s).map((f) => `${f.severity} ${f.agentName}`)).toEqual([
      'warn Al',
      'info Al',
      'info Bea',
    ]);
    const custom = doctorThresholds({ thresholds: { instructionsChars: 50 }, dismissed: [] });
    expect(custom).toMatchObject({ instructionsChars: 50, mcpTools: 40 });
    expect(doctorFindings(snap(), custom).map((f) => f.ruleId)).toEqual(['instructions-long']);
    expect(() => doctorThresholds({ thresholds: { mcpTools: 0 } })).toThrow();
  });
});

describe('claude-md-long (#145d)', () => {
  const md = (lines: number, characters: number) =>
    run(snap({}, { agents: [], projectFiles: [{ project: 'site', lines, characters }] }));
  it('fires above 300 lines or 20,000 characters, on the project, not an agent', () => {
    expect(md(300, 20_000)).toEqual([]);
    expect(md(301, 10).map((f) => f.ruleId)).toEqual(['claude-md-long']);
    const [f] = md(10, 20_001);
    expect(f).toMatchObject({ severity: 'warn', projectName: 'site', fix: { kind: 'manual' } });
    expect(f.agentId).toBeUndefined();
    expect(f.evidence).toMatchObject({ project: 'site', lines: 10, characters: 20_001 });
    const custom = doctorThresholds({ thresholds: { claudeMdLines: 5 } });
    expect(
      doctorFindings(
        snap({}, { agents: [], projectFiles: [{ project: 'p', lines: 6, characters: 1 }] }),
        custom,
      ),
    ).toHaveLength(1);
  });
});

describe('measured doctor rules (#145b)', () => {
  const past = (over: Partial<DoctorRun> = {}): DoctorRun => ({
    model: 'opus',
    configHash: 'h',
    mcpServers: ['gh'],
    skills: ['review'],
    tools: { calls: 1, mcpServers: [], skills: [] },
    baselineContextTokens: 50_000,
    inputTokens: 1000,
    cacheReadTokens: 100,
    outputTokens: 500,
    ...over,
  });
  const many = (n: number, over: Partial<DoctorRun> = {}) =>
    Array.from({ length: n }, () => past(over));
  const base = (runs: DoctorRun[]) =>
    snap({
      model: 'opus',
      mcp: [{ server: 'gh', tools: ['a'], serverTools: 1, own: true }],
      skills: [{ slug: 'review', description: 'x', assigned: true }],
      runs,
    });
  const all = [
    'cache-misses',
    'context-heavy',
    'heavy-model-light-work',
    'unused-mcp-server',
    'unused-skill',
  ];

  it('all fire at 10 runs and none below', () => {
    expect(ids(base(many(10))).sort()).toEqual(all);
    expect(ids(base(many(9)))).toEqual([]);
  });

  it('stays silent when used, light, cached or at the thresholds', () => {
    const quiet = many(10, {
      tools: { calls: 5, mcpServers: ['gh'], skills: ['review'] },
      baselineContextTokens: 40_000,
      cacheReadTokens: 500,
    });
    expect(ids(base(quiet))).toEqual([]);
  });

  it('never calls something unused without kept events or without a grant in the run', () => {
    const unknown = { baselineContextTokens: null, cacheReadTokens: null, outputTokens: null };
    expect(ids(base(many(10, { ...unknown, tools: null })))).toEqual([]);
    expect(ids(base(many(10, { ...unknown, mcpServers: [], skills: [] })))).toEqual([]);
  });

  it('context-heavy suggests tool search unless it is already on', () => {
    const steps = (toolSearch: 'auto' | 'on') => {
      const found = run(withSearch(toolSearch));
      const fix = found.find((f) => f.ruleId === 'context-heavy')!.fix;
      return (fix as { steps: string[] }).steps;
    };
    const withSearch = (toolSearch: 'auto' | 'on') => {
      const s = base(many(10));
      return { ...s, agents: s.agents.map((a) => ({ ...a, toolSearch })) };
    };
    expect(steps('auto')[0]).toContain('tool search to On');
    expect(steps('on')).toHaveLength(1);
  });

  it('cache misses count only the newest configuration', () => {
    const runs = [past({ configHash: 'new' }), ...many(12)];
    expect(ids(base(runs))).not.toContain('cache-misses');
  });

  it('offers fixes an agent update can apply', () => {
    const by = Object.fromEntries(run(base(many(10))).map((f) => [f.ruleId, f.fix]));
    expect(by['unused-mcp-server']).toEqual({ kind: 'remove-mcp-grant', server: 'gh' });
    expect(by['unused-skill']).toEqual({ kind: 'unassign-skill', slug: 'review' });
    const fix = by['heavy-model-light-work'] as { patch: object };
    const current = agentFieldsSchema.parse({ name: 'Dev', runtime: 'claude', model: 'opus' });
    expect(parseAgentUpdate(current, fix.patch).model).toBe('sonnet');
  });
});
