import { describe, it, expect } from 'vitest';
import {
  agentPacks,
  agentSchema,
  agentTemplates,
  builtInTemplates,
  builtInTemplatesSchema,
  hireSchema,
  proposeName,
  templateDataSchema,
} from '../packages/shared/src/index';
import builtIn from '../packages/shared/src/agent-templates.json';
import {
  defaultNames,
  hireChoices,
  hirePlan,
  missingConnections,
  type SavedTemplate,
} from '../apps/web/components/agents/hire-plan';

const ctx = {
  departments: [{ id: crypto.randomUUID(), name: 'QA' }],
  skills: [],
  connections: [{ id: crypto.randomUUID(), kind: 'anthropic_key' }],
  mcpServers: [],
};

describe('built-in templates', () => {
  it('validate every template against the current agent contract', () => {
    expect(builtInTemplates.version).toBeGreaterThan(0);
    for (const [key, t] of Object.entries(agentTemplates)) {
      const agent = agentSchema.safeParse({ ...t.fields, name: t.label });
      expect(agent.success, `${key}: ${agent.error?.message}`).toBe(true);
    }
  });

  it('give every pack known templates and a department', () => {
    expect(Object.keys(agentPacks)).toEqual(['engineering', 'content', 'support']);
    for (const pack of Object.values(agentPacks))
      for (const key of pack.templates) expect(agentTemplates[key]).toBeDefined();
  });

  it('refuse an off-catalog model and a pack naming an unknown template', () => {
    const bad = structuredClone(builtIn);
    bad.templates.developer.fields.model = 'gpt-6.2-astra';
    bad.packs.engineering.templates.push('missing');
    const issues = builtInTemplatesSchema.safeParse(bad).error!.issues;
    expect(issues.map((x) => x.path.join('.'))).toEqual([
      'templates.developer',
      'packs.engineering',
    ]);
  });
});

describe('proposeName', () => {
  it('keeps a free name and numbers a taken one, case-insensitively', () => {
    expect(proposeName('Developer', ['QA'])).toBe('Developer');
    expect(proposeName('Developer', ['developer', 'Developer 2'])).toBe('Developer 3');
  });
  it('cuts a numbered proposal to the 16-character name limit', () => {
    const name = proposeName('Senior reviewer', ['Senior reviewer']);
    expect(name).toBe('Senior reviewe 2');
    expect(name.length).toBeLessThanOrEqual(16);
  });
});

describe('hire plan', () => {
  it('builds a pack in its department with unique, valid agents', () => {
    const plan = hirePlan('pack:engineering', [], ctx);
    expect(plan.department).toBe('Engineering');
    const names = defaultNames(plan.slots, [
      { name: 'Developer', archivedAt: null },
      { name: 'QA', archivedAt: '2026-11-01' },
    ]);
    expect(names).toEqual(['Developer 2', 'QA', 'Senior reviewer']);
    const body = hireSchema.parse({
      department: plan.department,
      agents: plan.slots.map((slot, i) => slot.build(names[i])),
    });
    expect(body.agents.map((a) => a.role)).toEqual([
      'Developer',
      'QA Engineer',
      'Senior Engineer · Reviewer',
    ]);
    expect(body.agents[1].departmentId).toBe(ctx.departments[0].id);
  });

  it('re-creates a saved template with only the new name', () => {
    const data = templateDataSchema.parse({ runtime: 'codex', role: 'Ops', instructions: 'Hi' });
    const saved: SavedTemplate[] = [{ id: 'abc', name: 'Ops', data }];
    const plan = hirePlan('saved:abc', saved, ctx);
    expect(plan.slots[0].build('Olive')).toEqual({ ...data, name: 'Olive' });
    expect(hireChoices(saved).map((g) => g.group)).toEqual([
      'Department packs',
      'Templates',
      'Saved templates',
    ]);
    expect(hirePlan('saved:gone', saved, ctx).slots).toEqual([]);
  });

  it('lists templates whose runtime has no connection', () => {
    const plan = hirePlan('pack:content', [], ctx);
    expect(missingConnections(plan.slots, ctx.connections)).toEqual(['Content writer', 'Editor']);
    expect(missingConnections(hirePlan('template:qa', [], ctx).slots, ctx.connections)).toEqual([]);
  });

  it('refuses an empty hire and more than ten agents', () => {
    expect(hireSchema.safeParse({ agents: [] }).success).toBe(false);
    const agent = { name: 'A', runtime: 'claude' };
    expect(hireSchema.safeParse({ agents: Array(11).fill(agent) }).success).toBe(false);
    expect(hireSchema.safeParse({ agents: [agent] }).success).toBe(true);
  });
});
