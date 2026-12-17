import {
  agentTemplates,
  permissionsFor,
  runtimeCatalog,
  runtimeDefaults,
  type AgentInput,
  type AgentTemplateKey,
  type CommandRules,
  type PermissionDefaults,
  type Runtime,
} from '@crewfloor/shared';
import type { ApiIssue } from '../../lib/api';

/** Editor state: the API body, with budgets kept as the number inputs' strings ('' = no limit). */
export type AgentForm = Omit<AgentInput, 'budgetMonthlyUsd' | 'runCapUsd'> & {
  budgetMonthlyUsd: string;
  runCapUsd: string;
};
export type FormContext = {
  departments: { id: string; name: string }[];
  skills: { id: string; slug: string }[];
  connections: { id: string; kind: string }[];
  mcpServers: { id: string; name: string }[];
  /** Saved in Settings → Policies; missing runtimes use the built-in defaults. */
  permissionDefaults?: PermissionDefaults;
  /** #26: saved in Settings → Policies; new agents start with them. */
  commandRuleDefaults?: CommandRules;
};

const money = (value: number | null) => (value === null ? '' : String(value));
const amount = (value: string) => (value.trim() === '' ? null : Number(value));

/** Picks only the editable fields, so server columns (id, timestamps) never go back in a body. */
export function agentToForm(a: AgentInput): AgentForm {
  return {
    name: a.name,
    role: a.role,
    departmentId: a.departmentId,
    reportsTo: a.reportsTo,
    runtime: a.runtime,
    acpAgent: a.acpAgent ?? null,
    connectionId: a.connectionId,
    model: a.model,
    effort: a.effort,
    instructions: a.instructions,
    permissions: a.permissions,
    budgetMonthlyUsd: money(a.budgetMonthlyUsd),
    runCapUsd: money(a.runCapUsd),
    budgetWarnPct: a.budgetWarnPct,
    maxConcurrentRuns: a.maxConcurrentRuns,
    voice: a.voice,
    avatarColor: a.avatarColor,
    subagents: a.subagents,
    skillIds: a.skillIds,
    skillPins: a.skillPins,
    mcpGrants: a.mcpGrants,
    pluginIds: a.pluginIds,
    disabledPluginIds: a.disabledPluginIds,
    disabledSkillIds: a.disabledSkillIds,
    extraDisabledTools: a.extraDisabledTools,
    commandRules: a.commandRules ?? { allow: [], deny: [] },
  };
}

export function fromForm({ budgetMonthlyUsd, runCapUsd, ...rest }: AgentForm): AgentInput {
  return { ...rest, budgetMonthlyUsd: amount(budgetMonthlyUsd), runCapUsd: amount(runCapUsd) };
}

/**
 * Only the fields that differ from the loaded agent, so untouched legacy values (long migrated
 * names, models since dropped from the catalog) do not block other edits (parseAgentUpdate).
 */
export function changedFields(form: AgentForm, initial: AgentForm): Partial<AgentInput> {
  const next = fromForm(form);
  const before = fromForm(initial);
  return Object.fromEntries(
    Object.entries(next).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key as keyof AgentInput]),
    ),
  );
}

export function firstConnection(runtime: Runtime, connections: FormContext['connections']) {
  const kinds: string[] = runtimeCatalog[runtime].connections;
  return connections.find((c) => kinds.includes(c.kind))?.id ?? null;
}

export function applyRuntime(
  form: AgentForm,
  runtime: Runtime,
  ctx: Pick<FormContext, 'connections' | 'permissionDefaults'>,
): AgentForm {
  return {
    ...form,
    runtime,
    // #114: OpenCode is the only ACP agent so far.
    acpAgent: runtime === 'acp' ? 'opencode' : null,
    connectionId: firstConnection(runtime, ctx.connections),
    model: runtimeDefaults[runtime].model,
    effort: null,
    permissions: permissionsFor(runtime, ctx.permissionDefaults),
    subagents: form.subagents.map((x) => ({ ...x, model: null })),
  };
}

/** A new agent from a template; `missing*` count template skills and MCP servers not set up here. */
export function templateForm(key: AgentTemplateKey, name: string, ctx: FormContext) {
  const template = agentTemplates[key];
  const skillIds = template.skillSlugs
    .map((slug) => ctx.skills.find((s) => s.slug === slug)?.id)
    .filter((id): id is string => !!id);
  const mcpGrants = template.mcpServers
    .map((server) => ctx.mcpServers.find((m) => m.name === server)?.id)
    .filter((id): id is string => !!id)
    .map((serverId) => ({ serverId, tools: null }));
  const form: AgentForm = {
    ...template.fields,
    name,
    departmentId: ctx.departments.find((d) => d.name === template.department)?.id ?? null,
    reportsTo: null,
    connectionId: firstConnection(template.fields.runtime, ctx.connections),
    permissions: permissionsFor(template.fields.runtime, ctx.permissionDefaults),
    commandRules: ctx.commandRuleDefaults ?? template.fields.commandRules,
    skillIds,
    skillPins: {},
    mcpGrants,
    pluginIds: [],
    disabledPluginIds: [],
    disabledSkillIds: [],
    budgetMonthlyUsd: '',
    runCapUsd: '',
  };
  return {
    form,
    missingSkills: template.skillSlugs.length - skillIds.length,
    missingMcp: template.mcpServers.length - mcpGrants.length,
  };
}

type SkillRow = { id: string; global?: boolean };
type AgentSkills = Pick<AgentForm, 'runtime' | 'skillIds' | 'disabledSkillIds'>;
// OpenRouter inlines skill bodies, so global skills never reach it (resolveLaunch).
const inherited = (s: SkillRow, a: AgentSkills) => !!s.global && a.runtime !== 'openrouter';

/** Whether the agent's runs load the skill: assigned, or global and not opted out. */
export const skillOn = (s: SkillRow, a: AgentSkills) =>
  a.skillIds.includes(s.id) || (inherited(s, a) && !a.disabledSkillIds.includes(s.id));

/** Off: drops the assignment and opts out of a global skill. On: lifts the opt-out, else assigns. */
export function toggleSkill(s: SkillRow, a: AgentSkills) {
  const disabledSkillIds = a.disabledSkillIds.filter((x) => x !== s.id);
  if (skillOn(s, a))
    return {
      skillIds: a.skillIds.filter((x) => x !== s.id),
      disabledSkillIds: inherited(s, a) ? [...disabledSkillIds, s.id] : disabledSkillIds,
    };
  return { skillIds: inherited(s, a) ? a.skillIds : [...a.skillIds, s.id], disabledSkillIds };
}

/** Field name → message; issues without a field path are keyed '' for the drawer's alert. */
export function issuesByField(issues: ApiIssue[]) {
  const byField: Record<string, string> = {};
  for (const { path, message } of issues) {
    const key = typeof path[0] === 'string' ? path[0] : '';
    byField[key] = byField[key] ? `${byField[key]}; ${message}` : message;
  }
  return byField;
}
