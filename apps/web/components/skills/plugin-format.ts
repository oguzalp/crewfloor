import type { PluginContents } from '@crewfloor/shared';

/** A row of `GET /state` → `hostPlugins`. */
export type HostPluginRow = {
  id: string;
  name: string;
  marketplace: string;
  version: string | null;
  latestVersion?: string | null;
  contents: PluginContents;
  heavy: boolean;
  installed: boolean;
  enabled: boolean;
  global: boolean;
  access: {
    agents: { agentId: string; name: string }[];
    departments: { departmentId: string; name: string }[];
  };
};
type AgentPlugins = {
  departmentId: string | null;
  pluginIds: string[];
  disabledPluginIds: string[];
};
export type PluginSource = 'agent' | 'department' | 'global';

/** Where an agent gets the plugin from without its own grant, if anywhere. */
function inheritedSource(p: HostPluginRow, departmentId: string | null): PluginSource | null {
  if (departmentId && p.access.departments.some((d) => d.departmentId === departmentId))
    return 'department';
  return p.global && !p.heavy ? 'global' : null;
}

/** The most direct source: the agent's grant, then its department, then available to all. */
export const pluginSource = (p: HostPluginRow, a: AgentPlugins): PluginSource | null =>
  a.pluginIds.includes(p.id) ? 'agent' : inheritedSource(p, a.departmentId);

/** Whether the agent's runs load the plugin, as `resolveLaunch()` decides. */
export const pluginOn = (p: HostPluginRow, a: AgentPlugins) =>
  p.installed && p.enabled && !a.disabledPluginIds.includes(p.id) && pluginSource(p, a) !== null;

/**
 * Off: drops the agent's grant and opts out of an inherited source. On: lifts the opt-out, and
 * grants the plugin when nothing else gives it to the agent.
 */
export function togglePlugin(p: HostPluginRow, a: AgentPlugins) {
  const inherited = inheritedSource(p, a.departmentId) !== null;
  const disabled = a.disabledPluginIds.filter((x) => x !== p.id);
  if (pluginOn(p, a))
    return {
      pluginIds: a.pluginIds.filter((x) => x !== p.id),
      disabledPluginIds: inherited ? [...disabled, p.id] : disabled,
    };
  const granted = inherited || a.pluginIds.includes(p.id);
  return { pluginIds: granted ? a.pluginIds : [...a.pluginIds, p.id], disabledPluginIds: disabled };
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** "2 skills · 1 command · hooks: SessionStart · MCP: search" */
export function contentsSummary(c: PluginContents) {
  const parts = [
    c.skills.length && count(c.skills.length, 'skill'),
    c.agents.length && count(c.agents.length, 'subagent'),
    c.commands.length && count(c.commands.length, 'command'),
    c.hooks.length && `hooks: ${c.hooks.join(', ')}`,
    c.mcpServers.length && `MCP: ${c.mcpServers.join(', ')}`,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Nothing Crewfloor can load';
}

/** Who loads the plugin: everyone for a light global one, else its grants. */
export function usedBy(p: HostPluginRow) {
  if (!p.enabled) return 'Off for all agents';
  const granted = [...p.access.departments, ...p.access.agents].map((x) => x.name);
  if (p.global && !p.heavy) return 'All agents';
  return granted.length ? granted.join(', ') : 'No access yet';
}

/** The version an update would install, when the last check found another one than is installed. */
export const newVersion = (p: HostPluginRow) =>
  p.latestVersion && p.latestVersion !== p.version ? p.latestVersion : null;
