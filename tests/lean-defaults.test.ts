import { describe, expect, it } from 'vitest';
import {
  agentSchema,
  agentTemplates,
  builtInTemplatesSchema,
  defaultPermissions,
  trimmedTools,
} from '../packages/shared/src/index';
import builtIn from '../packages/shared/src/agent-templates.json';
import { configHash, type ConfigHashInput } from '../apps/api/src/config-hash';
import { skillOn, toggleSkill } from '../apps/web/components/agents/agent-form';

describe('trimmedTools (#144)', () => {
  it('removes the tools of each denied permission plus the extras, sorted once', () => {
    expect(trimmedTools(defaultPermissions)).toEqual([]);
    const denied = { ...defaultPermissions, bash: 'deny', external: 'deny' } as const;
    expect(trimmedTools(denied)).toEqual(['Bash', 'WebFetch', 'WebSearch']);
    expect(trimmedTools({ ...denied, write: 'deny' }, ['NotebookEdit', 'Agent'])).toEqual([
      'Agent',
      'Bash',
      'Edit',
      'NotebookEdit',
      'WebFetch',
      'WebSearch',
      'Write',
    ]);
    // Ask is not deny: the tool stays and the call prompts.
    expect(trimmedTools({ ...defaultPermissions, bash: 'ask', write: 'ask' })).toEqual([]);
  });
});

describe('configHash (#144)', () => {
  const base: ConfigHashInput = {
    provider: 'claude',
    model: 'sonnet',
    effort: 'medium',
    instructions: 'Ship small slices.',
    disallowedTools: ['Bash', 'WebFetch'],
    toolSearch: 'auto',
    skills: [
      { slug: 'a', revision: 1 },
      { slug: 'b', revision: 2 },
    ],
    plugins: [{ name: 'notes', path: '/p/notes', version: '1.0.0' }],
    mcpServers: [{ name: 'docs', tools: ['search', 'read'] }],
    subagents: [{ slug: 'explorer', model: 'haiku' }],
  };

  it('is stable for the same config in any row order', () => {
    expect(configHash(base)).toMatch(/^[0-9a-f]{64}$/);
    expect(
      configHash({
        ...base,
        disallowedTools: ['WebFetch', 'Bash'],
        skills: [...base.skills].reverse(),
        mcpServers: [{ name: 'docs', tools: ['read', 'search'] }],
        // The path is host-specific; name and version identify the plugin.
        plugins: [{ name: 'notes', path: '/other/notes', version: '1.0.0' }],
      }),
    ).toBe(configHash(base));
  });

  it('changes with instructions, a skill revision, a grant, a plugin version or the effort', () => {
    const changes: Partial<ConfigHashInput>[] = [
      { instructions: 'Ship big slices.' },
      { skills: [{ slug: 'a', revision: 2 }, base.skills[1]] },
      { mcpServers: [{ name: 'docs', tools: null }] },
      { mcpServers: [] },
      { plugins: [{ name: 'notes', path: '/p/notes', version: '1.1.0' }] },
      { effort: 'high' },
      { disallowedTools: [] },
      { toolSearch: 'off' },
    ];
    for (const change of changes)
      expect(configHash({ ...base, ...change })).not.toBe(configHash(base));
  });
});

describe('template effort defaults (#144)', () => {
  it('sets an explicit effort below max on every built-in template', () => {
    for (const t of Object.values(agentTemplates)) {
      expect(t.fields.effort).toBeTruthy();
      expect(t.fields.effort).not.toBe('max');
    }
    expect(agentTemplates['senior-reviewer'].fields.effort).toBe('high');
    const bad = structuredClone(builtIn) as any;
    bad.templates.developer.fields.effort = 'max';
    expect(builtInTemplatesSchema.safeParse(bad).success).toBe(false);
  });

  it('gives code templates a read-only haiku explorer', () => {
    for (const key of ['developer', 'qa', 'senior-reviewer']) {
      const explorer = agentTemplates[key].fields.subagents.find((s) => s.slug === 'explorer');
      expect(explorer).toMatchObject({ model: 'haiku', tools: ['Read', 'Grep', 'Glob'] });
    }
  });

  it('defaults a new agent to medium effort', () => {
    expect(agentSchema.parse({ name: 'Plain', runtime: 'claude' }).effort).toBe('medium');
    expect(agentSchema.parse({ name: 'Plain', runtime: 'claude', effort: null }).effort).toBeNull();
  });
});

describe('agent skill switches (#144)', () => {
  const global = { id: 'g', global: true };
  const own = { id: 'o', global: false };
  const agent = { runtime: 'claude' as const, skillIds: ['o'], disabledSkillIds: [] as string[] };

  it('turns a global skill off with an opt-out and an assigned one off by unassigning', () => {
    expect(skillOn(global, agent)).toBe(true);
    const off = { ...agent, ...toggleSkill(global, agent) };
    expect(off.disabledSkillIds).toEqual(['g']);
    expect(skillOn(global, off)).toBe(false);
    expect({ ...off, ...toggleSkill(global, off) }.disabledSkillIds).toEqual([]);
    expect(toggleSkill(own, agent)).toEqual({ skillIds: [], disabledSkillIds: [] });
    expect(toggleSkill(own, { ...agent, skillIds: [] }).skillIds).toEqual(['o']);
  });

  it('never counts global skills for OpenRouter agents', () => {
    const router = { ...agent, runtime: 'openrouter' as const, skillIds: [] };
    expect(skillOn(global, router)).toBe(false);
    expect(toggleSkill(global, router)).toEqual({ skillIds: ['g'], disabledSkillIds: [] });
  });
});
