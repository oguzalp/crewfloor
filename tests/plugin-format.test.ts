import { describe, expect, it } from 'vitest';
import {
  contentsSummary,
  pluginOn,
  pluginSource,
  togglePlugin,
  usedBy,
  type HostPluginRow,
} from '../apps/web/components/skills/plugin-format';
import { agentSchema } from '../packages/shared/src/index';

const contents = { skills: [], agents: [], commands: [], hooks: [], mcpServers: [] };
const plugin = (extra: Partial<HostPluginRow> = {}): HostPluginRow => ({
  id: 'p1',
  name: 'writer',
  marketplace: 'official',
  version: '1.0.0',
  contents,
  heavy: false,
  installed: true,
  enabled: true,
  global: true,
  access: { agents: [], departments: [] },
  ...extra,
});
const agent = (extra = {}) => ({
  departmentId: 'eng' as string | null,
  pluginIds: [] as string[],
  disabledPluginIds: [] as string[],
  ...extra,
});
const engGrant = { agents: [], departments: [{ departmentId: 'eng', name: 'Engineering' }] };

describe('agent plugin switches (#144)', () => {
  it('names the most direct source and loads only installed, enabled, not opted-out plugins', () => {
    expect(pluginSource(plugin(), agent())).toBe('global');
    expect(pluginSource(plugin({ access: engGrant }), agent())).toBe('department');
    expect(pluginSource(plugin(), agent({ pluginIds: ['p1'] }))).toBe('agent');
    expect(pluginSource(plugin({ heavy: true }), agent())).toBeNull();
    expect(pluginOn(plugin({ heavy: true }), agent())).toBe(false);
    expect(pluginOn(plugin({ enabled: false }), agent({ pluginIds: ['p1'] }))).toBe(false);
    expect(pluginOn(plugin({ installed: false }), agent())).toBe(false);
    expect(pluginOn(plugin(), agent({ disabledPluginIds: ['p1'] }))).toBe(false);
  });

  it('turns an inherited plugin off with an opt-out and back on by lifting it', () => {
    const off = togglePlugin(plugin(), agent());
    expect(off).toEqual({ pluginIds: [], disabledPluginIds: ['p1'] });
    expect(togglePlugin(plugin(), agent(off))).toEqual({ pluginIds: [], disabledPluginIds: [] });
  });

  it('grants a heavy plugin and removes only the grant when turned off', () => {
    const heavy = plugin({ heavy: true });
    const on = togglePlugin(heavy, agent());
    expect(on).toEqual({ pluginIds: ['p1'], disabledPluginIds: [] });
    expect(togglePlugin(heavy, agent(on))).toEqual({ pluginIds: [], disabledPluginIds: [] });
    // Granted and inherited: off needs both, or the department would keep it on.
    const both = togglePlugin(plugin({ heavy: true, access: engGrant }), agent(on));
    expect(both).toEqual({ pluginIds: [], disabledPluginIds: ['p1'] });
  });

  it('summarises contents and who uses the plugin', () => {
    expect(
      contentsSummary({
        ...contents,
        skills: [{ name: 'a', description: '' }],
        commands: ['x', 'y'],
        hooks: ['SessionStart'],
        mcpServers: ['search'],
      }),
    ).toBe('1 skill · 2 commands · hooks: SessionStart · MCP: search');
    expect(usedBy(plugin())).toBe('All agents');
    expect(usedBy(plugin({ heavy: true, access: engGrant }))).toBe('Engineering');
    expect(usedBy(plugin({ global: false }))).toBe('No access yet');
    expect(usedBy(plugin({ enabled: false }))).toBe('Off for all agents');
  });

  it('rejects duplicate plugin ids on an agent', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const parsed = agentSchema.safeParse({ name: 'Dup', runtime: 'claude', pluginIds: [id, id] });
    expect(parsed.error?.issues[0]).toMatchObject({ path: ['pluginIds'] });
  });
});
