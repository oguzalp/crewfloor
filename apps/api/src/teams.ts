import { Router } from 'express';
import { and, asc, inArray, isNull } from 'drizzle-orm';
import {
  commandRulesSchema,
  exportTeamSchema,
  firstConnection,
  importTeamSchema,
  permissionDefaultsSchema,
  plannedAgent,
  planTeam,
  previewTeamSchema,
  readTeamFile,
  renameSkill,
  retargetSteps,
  skillNeedsChoice,
  teamAgentSchema,
  teamFileSchema,
  teamFindings,
  workflowAgents,
  type TeamAgent,
} from '@crewfloor/shared';
import { departmentNamed } from './agent-templates.js';
import { insertAgent, listAgents, lockAgents, NotFoundError } from './agents.js';
import { db, type Tx } from './db.js';
import { assertProjectActive } from './project-archive.js';
import * as s from './schema.js';
import { insertSkill } from './service.js';
import { getWorkflow, insertWorkflow } from './workflow-routes.js';

type Agent = Awaited<ReturnType<typeof listAgents>>[number];
const pick = (row: object, keys: string[]) =>
  Object.fromEntries(Object.entries(row).filter(([key]) => keys.includes(key)));

/**
 * #190: the chosen agents and workflows as one file, with the skills and agents they need. It
 * writes nothing; `findings` and `notes` are for the person who is about to share the file.
 */
export async function exportTeam(raw: unknown) {
  const input = exportTeamSchema.parse(raw);
  const chosen = await Promise.all([...new Set(input.workflowIds)].map((id) => getWorkflow(id)));
  const fixed = chosen.flatMap((w) => workflowAgents(w.steps as never));
  const ids = [...new Set([...input.agentIds, ...fixed])];
  const agents = ids.length
    ? await listAgents(and(inArray(s.agents.id, ids), isNull(s.agents.archivedAt)))
    : [];
  if (agents.length !== ids.length)
    throw new Error('An agent you chose, or one a workflow names, was retired. Pick another first');
  const nameOf = new Map(agents.map((a) => [a.id, a.name]));
  const [departments, skills, servers, plugins] = await Promise.all([
    db.select().from(s.departments),
    db.select().from(s.skills).orderBy(asc(s.skills.slug)),
    db.select({ id: s.mcpServers.id, name: s.mcpServers.name }).from(s.mcpServers),
    db.select().from(s.hostPlugins),
  ]);
  const notes: string[] = [];
  const toFile = (agent: Agent): TeamAgent => {
    const manager = agent.reportsTo ? nameOf.get(agent.reportsTo) : null;
    if (agent.reportsTo && !manager)
      notes.push(`${agent.name} reports to an agent that is not in the file`);
    if (Object.keys(agent.skillPins).length)
      notes.push(`${agent.name} uses an older version of a skill; the file holds the latest`);
    return teamAgentSchema.parse({
      ...pick(agent, Object.keys(teamAgentSchema.shape)),
      department: departments.find((d) => d.id === agent.departmentId)?.name ?? null,
      reportsTo: manager ?? null,
      skills: skills.filter((x) => agent.skillIds.includes(x.id)).map((x) => x.slug),
      mcpServers: agent.mcpGrants.map((g) => ({
        name: servers.find((x) => x.id === g.serverId)!.name,
        tools: g.tools,
      })),
      plugins: plugins
        .filter((p) => agent.pluginIds.includes(p.id))
        .map((p) => `${p.name}@${p.marketplace}`),
    });
  };
  const teamAgents = agents.map(toFile);
  const used = new Set(teamAgents.flatMap((a) => a.skills));
  const shared = skills.filter((x) => x.global && !used.has(x.slug)).map((x) => x.slug);
  if (shared.length)
    notes.push(`Skills every agent gets here are not in the file: ${shared.join(', ')}`);
  const workflows = chosen.map((w) => {
    if ((w.trigger as { sourceId?: string } | null)?.sourceId)
      notes.push(`${w.name} starts from any task source after the import`);
    if (w.permissionReview === 'auto')
      notes.push(`${w.name} refuses what needs an approval after the import, instead of auto mode`);
    const status = (w.trigger as { status: string } | null)?.status;
    return {
      ...pick(w, ['name', 'loopLimit', 'maxDepth', 'unattended', 'maxDenials']),
      trigger: status ? { status } : null,
      steps: retargetSteps(w.steps as never[], (id) => nameOf.get(id)!).map((step) =>
        pick(step, [
          'name',
          'targetKind',
          'target',
          'promptTemplate',
          'transition',
          'approvalBefore',
          'branches',
          'canvas',
        ]),
      ),
    };
  });
  const file = teamFileSchema.parse({
    format: 'crewfloor-team',
    version: 1,
    name: input.name,
    description: input.description,
    agents: teamAgents,
    skills: skills
      .filter((x) => used.has(x.slug))
      .map((x) => ({ name: x.slug, content: x.content })),
    workflows,
  });
  const content = JSON.stringify(file, null, 2) + '\n';
  readTeamFile(content); // The same limits as the import, before anyone shares it.
  return {
    content,
    agents: teamAgents.map((a) => a.name),
    /** Agents that came along because a workflow names them. */
    added: agents.filter((a) => !input.agentIds.includes(a.id)).map((a) => a.name),
    skills: file.skills.map((x) => x.name),
    workflows: file.workflows.map((x) => x.name),
    notes,
    findings: teamFindings(file),
  };
}

async function planHere(tx: Tx | typeof db, content: string) {
  const file = readTeamFile(content);
  // One after the other: a transaction has one connection.
  const agents = await tx
    .select({ name: s.agents.name })
    .from(s.agents)
    .where(isNull(s.agents.archivedAt));
  const workflows = await tx.select({ name: s.workflows.name }).from(s.workflows);
  const skills = await tx
    .select({ id: s.skills.id, slug: s.skills.slug, content: s.skills.content })
    .from(s.skills);
  const connections = await tx
    .select({ id: s.connections.id, kind: s.connections.kind })
    .from(s.connections)
    .orderBy(asc(s.connections.name));
  const mcpServers = await tx
    .select({ id: s.mcpServers.id, name: s.mcpServers.name })
    .from(s.mcpServers);
  const plugins = await tx
    .select({
      id: s.hostPlugins.id,
      name: s.hostPlugins.name,
      marketplace: s.hostPlugins.marketplace,
    })
    .from(s.hostPlugins);
  const saved = await tx
    .select()
    .from(s.settings)
    .where(inArray(s.settings.key, ['permissionDefaults', 'commandRuleDefaults']));
  const setting = (key: string) => saved.find((x) => x.key === key)?.value;
  const plan = planTeam(file, {
    agents: agents.map((x) => x.name),
    workflows: workflows.map((x) => x.name),
    skills,
    connections,
    mcpServers,
    plugins,
    permissionDefaults: permissionDefaultsSchema.optional().parse(setting('permissionDefaults')),
    commandRuleDefaults: commandRulesSchema.optional().parse(setting('commandRuleDefaults')),
  });
  return { plan, connections };
}

/** What an import would do here. Writes nothing. */
export async function previewTeam(raw: unknown) {
  return (await planHere(db, previewTeamSchema.parse(raw).content)).plan;
}

/**
 * Makes the team, or nothing: one transaction under the agent lock, planned again inside it, so
 * names taken since the preview are renamed too. Workflows arrive off and no run starts.
 */
export async function importTeam(raw: unknown) {
  const input = importTeamSchema.parse(raw);
  return db.transaction(async (tx) => {
    await lockAgents(tx);
    const { plan, connections } = await planHere(tx, input.content);

    const skillIds = new Map<string, string>();
    for (const skill of plan.skills) {
      if (skill.state === 'same' || (skill.mineId && !input.skills.includes(skill.name))) {
        skillIds.set(skill.name, skill.mineId!);
        continue;
      }
      if (skillNeedsChoice(skill) && !input.skills.includes(skill.name)) continue;
      const text =
        skill.newName === skill.name ? skill.content : renameSkill(skill.content, skill.newName);
      skillIds.set(skill.name, (await insertSkill(tx, text, `team:${plan.name}`)).id);
    }

    const agentIds = new Map<string, string>();
    // The file has no cycles, so every round places the agents whose manager is in.
    for (let left = plan.agents; left.length;) {
      const ready = left.filter((x) => !x.agent.reportsTo || agentIds.has(x.agent.reportsTo));
      for (const item of ready) {
        const { agent } = item;
        const values = plannedAgent(item, input, {
          department: agent.department ? await departmentNamed(tx, agent.department) : null,
          manager: agent.reportsTo ? agentIds.get(agent.reportsTo)! : null,
          connection: firstConnection(agent.runtime, connections),
          skills: agent.skills.flatMap((name) => skillIds.get(name) ?? []),
        });
        agentIds.set(agent.name, await insertAgent(tx, values));
      }
      left = left.filter((x) => !ready.includes(x));
    }

    if (plan.workflows.length) {
      if (!input.projectId) throw new Error('Choose a project for the workflows');
      const [project] = await tx
        .select()
        .from(s.projects)
        .where(inArray(s.projects.id, [input.projectId]));
      if (!project) throw new NotFoundError('Project not found');
      assertProjectActive(project);
    }
    for (const { workflow, newName } of plan.workflows)
      await insertWorkflow(tx, {
        ...workflow,
        name: newName,
        projectId: input.projectId,
        enabled: false,
        steps: retargetSteps(workflow.steps, (name) => agentIds.get(name)!),
      });
    return {
      agents: plan.agents.map((x) => ({ id: agentIds.get(x.agent.name)!, name: x.newName })),
      workflows: plan.workflows.map((x) => x.newName),
    };
  });
}

export const teamRoutes = Router();
teamRoutes.post('/teams/export', async (req, res) => {
  res.json(await exportTeam(req.body));
});
teamRoutes.post('/teams/preview', async (req, res) => {
  res.json(await previewTeam(req.body));
});
teamRoutes.post('/teams/import', async (req, res) => {
  res.status(201).json(await importTeam(req.body));
});
