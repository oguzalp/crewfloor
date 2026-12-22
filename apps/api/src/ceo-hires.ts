import { getTableColumns } from 'drizzle-orm';
import type { TransactionSql } from 'postgres';
import {
  agentSchema,
  agentTemplates,
  templateAgent,
  type AgentInput,
  type PlanHire,
  type PlanTask,
  type TemplateContext,
} from '@crewfloor/shared';
import { agentColumns } from './agents.js';
import { ConflictError } from './errors.js';
import * as s from './schema.js';

export const activeNames = async (tx: TransactionSql) =>
  (await tx`SELECT name FROM agents WHERE archived_at IS NULL`).map((a) => a.name as string);

async function templateContext(tx: TransactionSql): Promise<TemplateContext> {
  const [settings] = await tx`SELECT
      (SELECT value FROM settings WHERE key='permissionDefaults') AS permissions,
      (SELECT value FROM settings WHERE key='commandRuleDefaults') AS rules`;
  return {
    departments: await tx<{ id: string; name: string }[]>`SELECT id, name FROM departments`,
    skills: await tx<{ id: string; slug: string }[]>`SELECT id, slug FROM skills`,
    // By name, as the hire dialog lists them, so both pick the same connection.
    connections: await tx<
      { id: string; kind: string }[]
    >`SELECT id, kind FROM connections ORDER BY name`,
    mcpServers: await tx<{ id: string; name: string }[]>`SELECT id, name FROM mcp_servers`,
    permissionDefaults: settings.permissions ?? undefined,
    commandRuleDefaults: settings.rules ?? undefined,
  };
}

/**
 * Inserts an agent on the caller's transaction. `insertAgent()` runs on the ORM's own pool, and
 * hires must commit or roll back together with the plan's tasks (#158).
 */
async function insertOn(tx: TransactionSql, agent: AgentInput) {
  const [taken] = await tx`SELECT 1 FROM agents
    WHERE lower(name) = lower(${agent.name}) AND archived_at IS NULL`;
  if (taken) throw new ConflictError(`Another agent is already called ${agent.name}`);
  const fields = agentColumns(agent) as Record<string, unknown>;
  const row = Object.fromEntries(
    Object.entries(getTableColumns(s.agents))
      .filter(([key]) => fields[key] !== undefined)
      .map(([key, col]) => [
        col.name,
        col.columnType === 'PgJsonb' ? tx.json(fields[key] as never) : (fields[key] as never),
      ]),
  );
  const [{ id }] = await tx`INSERT INTO agents ${tx(row)} RETURNING id`;
  for (const skillId of agent.skillIds)
    await tx`INSERT INTO agent_skills(agent_id,skill_id) VALUES(${id},${skillId})`;
  for (const { serverId } of agent.mcpGrants)
    await tx`INSERT INTO agent_mcp_grants(agent_id,server_id) VALUES(${id},${serverId})`;
  return id as string;
}

/**
 * Hires the plan's agents and points its tasks at them. `kept` is what the card sent: which hires
 * stay and under which name; the templates are always the stored ones.
 */
export async function hireIn(
  tx: TransactionSql,
  proposed: PlanHire[],
  kept: { key: string; name: string }[] | undefined,
  tasks: PlanTask[],
) {
  if (!proposed.length) return { hires: [], tasks };
  // The lock of every other agent write (lockAgents), taken on this connection.
  await tx`SELECT pg_advisory_xact_lock(765434)`;
  const chosen = proposed.flatMap((h) => {
    if (!kept) return [h];
    const edit = kept.find((k) => k.key === h.key);
    return edit ? [{ ...h, name: edit.name }] : [];
  });
  const lost = tasks.find(
    (t) =>
      proposed.some((h) => h.key === t.agentOrRole) && !chosen.some((h) => h.key === t.agentOrRole),
  );
  if (lost) throw new ConflictError(`"${lost.title}" needs the agent you removed`);
  const ctx = await templateContext(tx);
  const hires: PlanHire[] = [];
  for (const hire of chosen) {
    if (!Object.hasOwn(agentTemplates, hire.template))
      throw new ConflictError(`The template of ${hire.name} no longer exists`);
    const agent = agentSchema.parse(templateAgent(hire.template, hire.name, ctx));
    hires.push({ ...hire, agentId: await insertOn(tx, agent) });
  }
  return {
    hires,
    tasks: tasks.map((t) => {
      const hire = hires.find((h) => h.key === t.agentOrRole);
      return hire ? { ...t, agentOrRole: hire.agentId } : t;
    }),
  };
}
