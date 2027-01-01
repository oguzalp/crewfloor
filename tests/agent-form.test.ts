import { describe, it, expect } from 'vitest';
import { agentSchema, runtimeDefaults, type AgentInput } from '../packages/shared/src/index';
import {
  agentToForm,
  applyRuntime,
  changedFields,
  fromForm,
  issuesByField,
  templateForm,
} from '../apps/web/components/agents/agent-form';

const id = () => crypto.randomUUID();
const skillId = id();
const full: AgentInput = agentSchema.parse({
  name: 'Devon',
  role: 'Developer',
  departmentId: id(),
  reportsTo: id(),
  runtime: 'claude',
  connectionId: id(),
  model: 'sonnet',
  effort: 'high',
  instructions: 'Ship small',
  permissions: { ...runtimeDefaults.claude.permissions, push: 'ask' },
  budgetMonthlyUsd: 20,
  runCapUsd: 2.5,
  budgetWarnPct: 70,
  voice: 'calm',
  subagents: [{ slug: 'explorer', description: 'Reads code', model: 'haiku', tools: ['Read'] }],
  skillIds: [skillId],
  skillPins: { [skillId]: 2 },
  mcpGrants: [{ serverId: id(), tools: ['create_pr'] }],
});
const connections = [
  { id: 'codex-login', kind: 'codex_local_login' },
  { id: 'anthropic', kind: 'anthropic_key' },
  { id: 'router', kind: 'openrouter_key' },
];

describe('agent form mapping', () => {
  it('round-trips a full agent and ignores server columns', () => {
    const row = { ...full, id: id(), archivedAt: null, createdAt: 'x' };
    expect(fromForm(agentToForm(row))).toEqual(full);
    expect(Object.keys(fromForm(agentToForm(row)))).not.toContain('id');
  });
  it('turns empty budgets into null and keeps zero', () => {
    const form = { ...agentToForm(full), budgetMonthlyUsd: '', runCapUsd: '0' };
    expect(fromForm(form)).toMatchObject({ budgetMonthlyUsd: null, runCapUsd: 0 });
  });
  it('sends only changed fields on edit', () => {
    const initial = agentToForm(full);
    expect(changedFields(initial, initial)).toEqual({});
    expect(changedFields({ ...initial, role: 'Lead', budgetMonthlyUsd: '' }, initial)).toEqual({
      role: 'Lead',
      budgetMonthlyUsd: null,
    });
  });
});

describe('runtime switch', () => {
  it.each([
    ['claude', 'anthropic'],
    ['codex', 'codex-login'],
    ['openrouter', 'router'],
  ] as const)('resets %s to its defaults and first compatible connection', (runtime, conn) => {
    const next = applyRuntime(agentToForm(full), runtime, { connections });
    expect(next).toMatchObject({
      runtime,
      connectionId: conn,
      model: runtimeDefaults[runtime].model,
      effort: null,
      permissions: runtimeDefaults[runtime].permissions,
      name: 'Devon',
    });
    expect(next.subagents.map((x) => x.model)).toEqual([null]);
  });
  it('leaves the connection empty when none fits', () => {
    expect(applyRuntime(agentToForm(full), 'codex', { connections: [] }).connectionId).toBeNull();
  });
});

describe('saved permission defaults', () => {
  const codex = { ...runtimeDefaults.codex.permissions, bash: 'allow' as const };
  const permissionDefaults = { codex };
  it('start a runtime switch from the saved defaults, else the built-in ones', () => {
    const form = agentToForm(full);
    expect(applyRuntime(form, 'codex', { connections, permissionDefaults }).permissions).toEqual(
      codex,
    );
    expect(applyRuntime(form, 'claude', { connections, permissionDefaults }).permissions).toEqual(
      runtimeDefaults.claude.permissions,
    );
  });
  it('start a template from the saved defaults of its runtime', () => {
    const ctx = { departments: [], skills: [], connections: [], mcpServers: [] };
    const claude = { ...runtimeDefaults.claude.permissions, merge: 'ask' as const };
    expect(
      templateForm('developer', '', { ...ctx, permissionDefaults: { claude } }).form.permissions,
    ).toEqual(claude);
    expect(templateForm('developer', '', ctx).form.permissions).toEqual(
      runtimeDefaults.claude.permissions,
    );
  });
});

describe('templates and issues', () => {
  const [eng, skill, anthropic, github] = [id(), id(), id(), id()];
  const ctx = {
    departments: [{ id: eng, name: 'Engineering' }],
    skills: [{ id: skill, slug: 'testing-strategy' }],
    connections: [{ id: anthropic, kind: 'anthropic_key' }],
    mcpServers: [{ id: github, name: 'github' }],
  };
  it('fills a new agent from a template, keeping the name and skipping missing skills and servers', () => {
    const { form, missingSkills, missingMcp } = templateForm('developer', 'Devon', ctx);
    expect(form).toMatchObject({
      name: 'Devon',
      role: 'Developer',
      departmentId: eng,
      runtime: 'claude',
      model: 'sonnet',
      connectionId: anthropic,
      skillIds: [],
      budgetMonthlyUsd: '',
    });
    // #106: the developer template suggests no repository-specific skills.
    expect(missingSkills).toBe(0);
    expect(form.mcpGrants).toEqual([{ serverId: github, tools: null }]);
    expect(missingMcp).toBe(0);
    expect(agentSchema.safeParse(fromForm(form)).success).toBe(true);
    const qa = templateForm('qa', 'Quinn', ctx);
    expect(qa.form.skillIds).toEqual([skill]);
    expect(qa.missingSkills).toBe(0);
    expect(qa.form.mcpGrants).toEqual([{ serverId: github, tools: null }]);
    expect(qa.missingMcp).toBe(0);
    // #285: QA starts with a browser and adds its screenshots to the task.
    expect(qa.form.browser).toEqual({ mode: 'own', withoutAsking: true, proof: true });
    expect(form.browser.mode).toBe('off');
    // The content writer's servers are not in this registry.
    expect(templateForm('content-writer', '', ctx).missingMcp).toBe(2);
    expect(templateForm('content-writer', '', ctx).form.departmentId).toBeNull();
  });
  it('maps issues by their first path segment, path-less ones to the alert', () => {
    expect(
      issuesByField([
        { path: ['name'], message: 'Taken' },
        { path: ['subagents', 0, 'slug'], message: 'Use a lowercase slug' },
        { path: [], message: 'The run cap cannot exceed the monthly budget' },
        { path: ['name'], message: 'Too long' },
      ]),
    ).toEqual({
      name: 'Taken; Too long',
      subagents: 'Use a lowercase slug',
      '': 'The run cap cannot exceed the monthly budget',
    });
  });
});
