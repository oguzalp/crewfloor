import { eq, isNull } from 'drizzle-orm';
import {
  doctorFindings,
  doctorSettingsSchema,
  isFinding,
  parseSkill,
  projectFilesReportSchema,
  redact,
  type DoctorAgent,
  type DoctorRun,
  type DoctorReport,
  type DoctorSkipped,
  type Runtime,
} from '@crewfloor/shared';
import { db, sql } from './db.js';
import * as s from './schema.js';
import { listAgents } from './agents.js';
import { resolveLaunch } from './launch-agent.js';
import { listHostPlugins } from './plugin-routes.js';
import { runHistory } from './doctor-history.js';

type Agent = Awaited<ReturnType<typeof listAgents>>[number];
type Workspace = {
  serverTools: Map<string, number | null>;
  serverIds: Map<string, string>;
  departmentGrants: (typeof s.departmentMcpGrants.$inferSelect)[];
  globalSkills: Set<string>;
};
type Resolved = { agent: DoctorAgent; departmentId: string | null; plugins: string[] };

/**
 * The agent as its next run would load it, through the launch path itself, so grants, global
 * skills, pins, plugins and tool search cannot differ from a real run. Read-only, no provider calls.
 */
async function resolveAgent(agent: Agent, workspace: Workspace, runs: DoctorRun[]) {
  const { serverTools, serverIds, departmentGrants, globalSkills } = workspace;
  const ownsServer = (name: string) => {
    const id = serverIds.get(name);
    return (
      agent.mcpGrants.some((g) => g.serverId === id) &&
      !departmentGrants.some((g) => g.serverId === id && g.departmentId === agent.departmentId)
    );
  };
  // Only the agent fields of a launch are read when resolving an agent.
  const input = { projectId: '', prompt: '', model: '', baseRef: 'HEAD', skillIds: [] };
  const { launch, carry } = await sql.begin('read only', (tx) =>
    resolveLaunch(tx, { ...input, agentId: agent.id }, { inspect: true }),
  );
  if (!('mcpServers' in carry)) throw new Error('Agent not found');
  const doctorAgent: DoctorAgent = {
    id: agent.id,
    name: agent.name,
    runtime: agent.runtime as Runtime,
    model: launch.model,
    effort: launch.effort ?? null,
    instructionsChars: carry.instructions.length,
    runCapUsd: agent.runCapUsd,
    budgetMonthlyUsd: agent.budgetMonthlyUsd,
    toolSearch: carry.toolSearch,
    mcp: carry.mcpServers.map((m) => ({
      server: m.name,
      tools: m.tools,
      serverTools: serverTools.get(m.name) ?? null,
      own: ownsServer(m.name),
    })),
    // `launch.skillIds` and `carry.skills` share one order.
    skills: carry.skills.map((x, i) => ({
      slug: x.slug,
      description: parseSkill(x.content).description,
      assigned:
        agent.skillIds.includes(launch.skillIds[i]) && !globalSkills.has(launch.skillIds[i]),
    })),
    subagents: agent.subagents.map(({ slug, model, tools }) => ({ slug, model, tools })),
    runs,
  };
  return {
    agent: doctorAgent,
    departmentId: agent.departmentId,
    plugins: carry.plugins.map((p) => p.name),
  };
}

/** Heavy, loadable plugins granted to a department, with the Claude agents there that load them. */
async function departmentPlugins(resolved: Resolved[]) {
  const plugins = (await listHostPlugins()).filter((p) => p.heavy && p.installed && p.enabled);
  return plugins.flatMap((p) =>
    p.access.departments.map((d) => ({
      plugin: p.name,
      department: d.name,
      agents: resolved.filter(
        (r) => r.departmentId === d.departmentId && r.plugins.includes(p.name),
      ).length,
    })),
  );
}

/** Last measured CLAUDE.md sizes of existing projects; deleted projects drop out. */
async function projectFiles() {
  const [[row], projects] = await Promise.all([
    db.select().from(s.settings).where(eq(s.settings.key, 'projectFiles')),
    db.select({ id: s.projects.id, name: s.projects.name }).from(s.projects),
  ]);
  const report = projectFilesReportSchema.safeParse(row?.value);
  const names = new Map(projects.map((p) => [p.id, p.name]));
  return (report.data?.projects ?? []).flatMap(({ projectId, lines, characters }) => {
    const project = names.get(projectId);
    return project ? [{ project, lines, characters }] : [];
  });
}

/** Doctor findings for active agents and projects; `agentId` narrows them to one agent. */
export async function doctorReport(agentId?: string): Promise<DoctorReport> {
  const [agents, servers, departmentGrants, globals, [settings]] = await Promise.all([
    listAgents(isNull(s.agents.archivedAt)),
    db
      .select({ id: s.mcpServers.id, name: s.mcpServers.name, tools: s.mcpServers.tools })
      .from(s.mcpServers),
    db.select().from(s.departmentMcpGrants),
    db.select({ id: s.skills.id }).from(s.skills).where(eq(s.skills.global, true)),
    db.select().from(s.settings).where(eq(s.settings.key, 'doctor')),
  ]);
  const { thresholds, dismissed } = doctorSettingsSchema.parse(settings?.value ?? {});
  const history = await runHistory(thresholds.runWindow);
  const workspace: Workspace = {
    serverTools: new Map(servers.map((x) => [x.name, x.tools?.length ?? null])),
    serverIds: new Map(servers.map((x) => [x.name, x.id])),
    departmentGrants,
    globalSkills: new Set(globals.map((x) => x.id)),
  };
  const resolved: Resolved[] = [];
  const skipped: DoctorSkipped[] = [];
  // One agent whose launch would fail must not hide the others' findings.
  for (const agent of agents) {
    try {
      resolved.push(await resolveAgent(agent, workspace, history.get(agent.id) ?? []));
    } catch (error) {
      const reason = redact(error instanceof Error ? error.message : String(error));
      skipped.push({ agentId: agent.id, agentName: agent.name, reason });
    }
  }
  const snapshot = {
    agents: resolved.map((r) => r.agent),
    departmentPlugins: await departmentPlugins(resolved),
    projectFiles: await projectFiles(),
  };
  const updatedAt = new Map(agents.map((a) => [a.id, a.updatedAt.toISOString()]));
  // A dismissal lasts until the agent's configuration changes.
  const findings = doctorFindings(snapshot, thresholds).filter(
    (f) => !dismissed.some((d) => isFinding(d, f) && d.updatedAt === updatedAt.get(f.agentId!)),
  );
  if (!agentId) return { findings, skipped };
  return {
    findings: findings.filter((f) => f.agentId === agentId),
    skipped: skipped.filter((x) => x.agentId === agentId),
  };
}
