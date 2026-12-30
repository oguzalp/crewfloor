import { and, asc, eq, inArray, sql as dsql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  agentFieldsSchema,
  agentSchema,
  commandRulesSchema,
  parseAgentUpdate,
  runtimeCatalog,
  type AgentInput,
  type PermissionCategory,
  type Permissions,
  patchSchema,
} from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import * as s from './schema.js';
import { ConflictError } from './errors.js';

export class NotFoundError extends Error {}

/** Agents with their subagents, skill ids and MCP grants nested, as the API returns them. */
export async function listAgents(where?: SQL) {
  const rows = await db.select().from(s.agents).where(where).orderBy(asc(s.agents.createdAt));
  const ids = rows.map((x) => x.id);
  if (!ids.length) return [];
  const [subagents, skills, grants, budgets, plugins, disabled, disabledSkills] = await Promise.all(
    [
      db
        .select()
        .from(s.agentSubagents)
        .where(inArray(s.agentSubagents.agentId, ids))
        .orderBy(asc(s.agentSubagents.sort)),
      db.select().from(s.agentSkills).where(inArray(s.agentSkills.agentId, ids)),
      db.select().from(s.agentMcpGrants).where(inArray(s.agentMcpGrants.agentId, ids)),
      db
        .select()
        .from(s.budgets)
        .where(and(monthlyBudget, inArray(s.budgets.scopeId, ids))),
      db.select().from(s.agentPlugins).where(inArray(s.agentPlugins.agentId, ids)),
      db.select().from(s.agentDisabledPlugins).where(inArray(s.agentDisabledPlugins.agentId, ids)),
      db.select().from(s.agentDisabledSkills).where(inArray(s.agentDisabledSkills.agentId, ids)),
    ],
  );
  const pluginsOf = (rows: { agentId: string; pluginId: string }[], agentId: string) =>
    rows.filter((x) => x.agentId === agentId).map((x) => x.pluginId);
  return rows.map((agent) => ({
    ...agent,
    ...monthlyFields(budgets.find((x) => x.scopeId === agent.id)),
    subagents: subagents
      .filter((x) => x.agentId === agent.id)
      .map(({ slug, description, instructions, model, tools }) => ({
        slug,
        description,
        instructions,
        model,
        tools,
      })),
    skillIds: skills.filter((x) => x.agentId === agent.id).map((x) => x.skillId),
    skillPins: Object.fromEntries(
      skills
        .filter((x) => x.agentId === agent.id && x.revision !== null)
        .map((x) => [x.skillId, x.revision!]),
    ),
    mcpGrants: grants
      .filter((x) => x.agentId === agent.id)
      .map(({ serverId, tools }) => ({ serverId, tools })),
    pluginIds: pluginsOf(plugins, agent.id),
    disabledPluginIds: pluginsOf(disabled, agent.id),
    disabledSkillIds: disabledSkills.filter((x) => x.agentId === agent.id).map((x) => x.skillId),
  }));
}

// The agent API keeps budgetMonthlyUsd and budgetWarnPct; they are the agent's monthly budget row.
const monthlyBudget = and(eq(s.budgets.scope, 'agent'), eq(s.budgets.period, 'month'));
const monthlyFields = (row: { limitUsd: number; warnPct: number } | undefined) => ({
  budgetMonthlyUsd: row?.limitUsd ?? null,
  budgetWarnPct: row?.warnPct ?? 80,
});

async function saveMonthlyBudget(tx: Tx, agentId: string, agent: AgentInput) {
  const where = and(monthlyBudget, eq(s.budgets.scopeId, agentId));
  if (agent.budgetMonthlyUsd === null) {
    await tx.delete(s.budgets).where(where);
    return;
  }
  const values = { limitUsd: agent.budgetMonthlyUsd, warnPct: agent.budgetWarnPct };
  const [updated] = await tx
    .update(s.budgets)
    .set({ ...values, updatedAt: new Date() })
    .where(where)
    .returning({ id: s.budgets.id });
  if (!updated)
    await tx
      .insert(s.budgets)
      .values({ ...values, scope: 'agent', scopeId: agentId, period: 'month' });
}

export async function getAgent(id: string) {
  const [agent] = await listAgents(eq(s.agents.id, id));
  if (!agent) throw new NotFoundError('Agent not found');
  return agent;
}

// Serializes agent writes so two concurrent reports_to changes cannot form a cycle together.
export const lockAgents = (tx: Tx) => tx.execute(dsql`SELECT pg_advisory_xact_lock(765434)`);

// ZodError so the API returns the field path and the editor shows it next to the field.
const fieldError = (path: string, message: string) =>
  new z.ZodError([{ code: 'custom', path: [path], message }]);

async function checkReferences(tx: Tx, agent: AgentInput, selfId: string | null) {
  const [taken] = await tx
    .select({ id: s.agents.id })
    .from(s.agents)
    .where(
      dsql`lower(${s.agents.name}) = lower(${agent.name}) AND ${s.agents.archivedAt} IS NULL AND ${s.agents.id} IS DISTINCT FROM ${selfId}`,
    )
    .limit(1);
  if (taken) throw fieldError('name', `Another agent is already called ${agent.name}`);
  if (agent.departmentId) {
    const [department] = await tx
      .select()
      .from(s.departments)
      .where(eq(s.departments.id, agent.departmentId));
    if (!department) throw new Error('Department not found');
  }
  if (agent.connectionId) {
    const [connection] = await tx
      .select()
      .from(s.connections)
      .where(eq(s.connections.id, agent.connectionId));
    if (!connection) throw new Error('Connection not found');
    if (!(runtimeCatalog[agent.runtime].connections as string[]).includes(connection.kind))
      throw new Error(`A ${connection.kind} connection cannot run ${agent.runtime} agents`);
  }
  if (agent.projectIds.length) {
    // FOR SHARE: a project cannot be deleted while an agent is being limited to it.
    const found = await tx
      .select({ id: s.projects.id })
      .from(s.projects)
      .where(inArray(s.projects.id, agent.projectIds))
      .for('share');
    if (found.length !== agent.projectIds.length)
      throw fieldError('projectIds', 'Project not found');
  }
  if (agent.skillIds.length) {
    const found = await tx
      .select({ id: s.skills.id })
      .from(s.skills)
      .where(inArray(s.skills.id, agent.skillIds));
    if (found.length !== agent.skillIds.length) throw new Error('One or more skills are missing');
  }
  if (agent.disabledSkillIds.length) {
    const found = await tx
      .select({ id: s.skills.id })
      .from(s.skills)
      .where(inArray(s.skills.id, agent.disabledSkillIds));
    if (found.length !== agent.disabledSkillIds.length)
      throw fieldError('disabledSkillIds', 'Skill not found');
  }
  const pins = agent.skillIds.filter((id) => id in agent.skillPins);
  if (pins.length) {
    const found = await tx
      .select({ id: s.skillRevisions.id })
      .from(s.skillRevisions)
      .where(
        dsql`(${s.skillRevisions.skillId}, ${s.skillRevisions.revision}) IN (${dsql.join(
          pins.map((id) => dsql`(${id}::uuid, ${agent.skillPins[id]}::int)`),
          dsql`, `,
        )})`,
      );
    if (found.length !== pins.length) throw fieldError('skillPins', 'Skill revision not found');
  }
  const serverIds = agent.mcpGrants.map((x) => x.serverId);
  if (serverIds.length) {
    const found = await tx
      .select({ id: s.mcpServers.id })
      .from(s.mcpServers)
      .where(inArray(s.mcpServers.id, serverIds));
    if (found.length !== serverIds.length) throw fieldError('mcpGrants', 'MCP server not found');
  }
  for (const field of ['pluginIds', 'disabledPluginIds'] as const) {
    if (!agent[field].length) continue;
    const found = await tx
      .select({ id: s.hostPlugins.id })
      .from(s.hostPlugins)
      .where(inArray(s.hostPlugins.id, agent[field]));
    if (found.length !== agent[field].length) throw fieldError(field, 'Plugin not found');
  }
  const seen = new Set<string>();
  for (let manager = agent.reportsTo; manager;) {
    if (manager === selfId) throw fieldError('reportsTo', 'Reporting lines cannot form a cycle');
    if (seen.has(manager)) break;
    seen.add(manager);
    const [row] = await tx
      .select({ reportsTo: s.agents.reportsTo })
      .from(s.agents)
      .where(eq(s.agents.id, manager));
    if (!row) throw new Error('Manager agent not found');
    manager = row.reportsTo;
  }
}

async function replaceNested(tx: Tx, agentId: string, agent: AgentInput) {
  await tx.delete(s.agentSubagents).where(eq(s.agentSubagents.agentId, agentId));
  await tx.delete(s.agentSkills).where(eq(s.agentSkills.agentId, agentId));
  await tx.delete(s.agentMcpGrants).where(eq(s.agentMcpGrants.agentId, agentId));
  await tx.delete(s.agentPlugins).where(eq(s.agentPlugins.agentId, agentId));
  await tx.delete(s.agentDisabledPlugins).where(eq(s.agentDisabledPlugins.agentId, agentId));
  await tx.delete(s.agentDisabledSkills).where(eq(s.agentDisabledSkills.agentId, agentId));
  if (agent.subagents.length)
    await tx
      .insert(s.agentSubagents)
      .values(agent.subagents.map((x, sort) => ({ ...x, agentId, sort })));
  if (agent.skillIds.length)
    await tx.insert(s.agentSkills).values(
      agent.skillIds.map((skillId) => ({
        agentId,
        skillId,
        revision: agent.skillPins[skillId] ?? null,
      })),
    );
  if (agent.mcpGrants.length)
    await tx.insert(s.agentMcpGrants).values(agent.mcpGrants.map((x) => ({ ...x, agentId })));
  if (agent.pluginIds.length)
    await tx
      .insert(s.agentPlugins)
      .values(agent.pluginIds.map((pluginId) => ({ agentId, pluginId })));
  if (agent.disabledPluginIds.length)
    await tx
      .insert(s.agentDisabledPlugins)
      .values(agent.disabledPluginIds.map((pluginId) => ({ agentId, pluginId })));
  if (agent.disabledSkillIds.length)
    await tx
      .insert(s.agentDisabledSkills)
      .values(agent.disabledSkillIds.map((skillId) => ({ agentId, skillId })));
  await saveMonthlyBudget(tx, agentId, agent);
}

/** The agent's own columns: everything but the nested rows and the budget. */
export function agentColumns({
  subagents: _s,
  skillIds: _k,
  skillPins: _p,
  mcpGrants: _m,
  pluginIds: _pl,
  disabledPluginIds: _dp,
  disabledSkillIds: _ds,
  budgetMonthlyUsd: _b,
  budgetWarnPct: _w,
  ...agent
}: AgentInput) {
  return agent;
}

/** Inserts a parsed agent with its nested rows; the caller holds `lockAgents` in `tx`. */
export async function insertAgent(tx: Tx, agent: AgentInput) {
  await checkReferences(tx, agent, null);
  const [row] = await tx.insert(s.agents).values(agentColumns(agent)).returning();
  await replaceNested(tx, row.id, agent);
  return row.id;
}

export async function createAgent(raw: unknown) {
  const agent = agentSchema.parse(raw);
  const id = await db.transaction(async (tx) => {
    await lockAgents(tx);
    return insertAgent(tx, agent);
  });
  return getAgent(id);
}

type Agent = Awaited<ReturnType<typeof getAgent>>;

/**
 * Partial update; nested lists in the body replace the stored set. `audit` runs in the same
 * transaction under the agent lock with the agent as it was; throwing there rolls the update back.
 */
export async function updateAgent(
  id: string,
  raw: unknown,
  audit?: (tx: Tx, current: Agent, updatedAt: Date) => Promise<void>,
) {
  const patch = patchSchema(agentFieldsSchema).parse(raw);
  await db.transaction(async (tx) => {
    await lockAgents(tx);
    const current = await getAgent(id);
    if (current.archivedAt) throw new Error('Agent is archived');
    const agent = parseAgentUpdate(current, patch);
    await checkReferences(tx, agent, id);
    const updatedAt = new Date();
    await tx
      .update(s.agents)
      .set({ ...agentColumns(agent), updatedAt })
      .where(eq(s.agents.id, id));
    await replaceNested(tx, id, agent);
    await audit?.(tx, current, updatedAt);
  });
  return getAgent(id);
}

/**
 * "Always allow" from an approval: flips only the given categories from ask to allow, so a
 * category set to deny since stays denied. Returns the categories it changed.
 */
export async function allowCategories(tx: Tx, agentId: string, categories: PermissionCategory[]) {
  await lockAgents(tx);
  const [agent] = await tx.select().from(s.agents).where(eq(s.agents.id, agentId));
  if (!agent || agent.archivedAt) throw new Error('This agent is archived');
  const permissions = agent.permissions as Permissions;
  const changed = categories.filter((c) => permissions[c] === 'ask');
  if (changed.length)
    await tx
      .update(s.agents)
      .set({
        permissions: { ...permissions, ...Object.fromEntries(changed.map((c) => [c, 'allow'])) },
        updatedAt: new Date(),
      })
      .where(eq(s.agents.id, agentId));
  return { name: agent.name, changed };
}

/**
 * #26: "Always allow `<word> …`" from an approval adds the rule to the agent's allowed commands,
 * unless it is already there or a deny rule names it.
 */
export async function allowCommandRule(tx: Tx, agentId: string, rule: string) {
  await lockAgents(tx);
  const [agent] = await tx.select().from(s.agents).where(eq(s.agents.id, agentId));
  if (!agent || agent.archivedAt) throw new Error('This agent is archived');
  const rules = commandRulesSchema.parse(agent.commandRules ?? {});
  if (rules.deny.includes(rule)) throw new Error(`${agent.name} never allows ${rule}`);
  if (!rules.allow.includes(rule)) {
    if (rules.allow.length >= 50) throw new Error(`${agent.name} already has 50 allowed commands`);
    await tx
      .update(s.agents)
      .set({ commandRules: { ...rules, allow: [...rules.allow, rule] }, updatedAt: new Date() })
      .where(eq(s.agents.id, agentId));
  }
  return { name: agent.name };
}

/** Runs reference agents, so delete only archives. */
export async function archiveAgent(id: string) {
  const [row] = await db
    .update(s.agents)
    .set({ archivedAt: dsql`coalesce(${s.agents.archivedAt}, now())`, updatedAt: new Date() })
    .where(eq(s.agents.id, id))
    .returning();
  if (!row) throw new NotFoundError('Agent not found');
  return getAgent(id);
}

/** Brings a retired agent back. Refused (409) while a working agent has its name. */
export async function restoreAgent(id: string) {
  await db.transaction(async (tx) => {
    const [agent] = await tx
      .select({ name: s.agents.name })
      .from(s.agents)
      .where(eq(s.agents.id, id))
      .for('update');
    if (!agent) throw new NotFoundError('Agent not found');
    const [taken] = await tx
      .select({ id: s.agents.id })
      .from(s.agents)
      .where(
        dsql`lower(${s.agents.name}) = lower(${agent.name}) AND ${s.agents.archivedAt} IS NULL AND ${s.agents.id} <> ${id}`,
      );
    if (taken)
      throw new ConflictError(`Another agent is called ${agent.name}; rename one of them first`);
    await tx
      .update(s.agents)
      .set({ archivedAt: null, updatedAt: new Date() })
      .where(eq(s.agents.id, id));
  });
  return getAgent(id);
}
