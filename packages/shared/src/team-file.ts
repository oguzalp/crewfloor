import { z } from 'zod';
import { firstConnection, proposeName, templateFieldsSchema } from './agent-templates';
import {
  agentSchema,
  effortAllowed,
  emptyCommandRules,
  modelAllowed,
  permissionsFor,
  runtimeCatalog,
  toolList,
  type AgentInput,
  type CommandRules,
  type PermissionDefaults,
  type Permissions,
} from './agents';
import { parseSkill, redact } from './index';
import { workflowSchema, workflowStepSchema, workflowTriggerSchema } from './workflows';

/** #190: a team of agents, their skills and workflows as one readable file. */
export const TEAM_FILE_MAX = 1_000_000;
const label = z.string().trim().min(1).max(100);
/** Stands in for the ids a file never holds, so the full contracts can still check it. */
const PLACEHOLDER = '00000000-0000-4000-8000-000000000000';

// Inside a file an agent is named by its name, never by an id.
export const teamAgentSchema = templateFieldsSchema
  .omit({ budgetMonthlyUsd: true, runCapUsd: true, budgetWarnPct: true })
  .extend({
    name: label,
    department: label.nullable().default(null),
    reportsTo: label.nullable().default(null),
    /** Skill names from this file. */
    skills: z.array(z.string().max(64)).max(30).default([]),
    mcpServers: z
      .array(z.object({ name: label, tools: toolList }).strict())
      .max(50)
      .default([]),
    /** `name@marketplace`, as the host knows the plugin. */
    plugins: z.array(z.string().min(1).max(300)).max(50).default([]),
  })
  .strict();
export type TeamAgent = z.infer<typeof teamAgentSchema>;

export const teamWorkflowSchema = z
  .object({
    name: label,
    trigger: workflowTriggerSchema.omit({ sourceId: true }).nullable().default(null),
    loopLimit: z.number().int().min(1).max(10).default(3),
    maxDepth: z.number().int().min(1).max(50).nullable().default(null),
    unattended: z.boolean().default(false),
    maxDenials: z.number().int().min(1).max(50).default(5),
    steps: z
      .array(workflowStepSchema.omit({ id: true }).strict())
      .min(1)
      .max(20),
  })
  .strict();
export type TeamWorkflow = z.infer<typeof teamWorkflowSchema>;
type TeamStep = TeamWorkflow['steps'][number];

const teamSkillSchema = z.object({ name: z.string(), content: z.string().max(200000) }).strict();

/** The names of the agents a workflow's steps and branches are fixed to. */
export const workflowAgents = (steps: Pick<TeamStep, 'targetKind' | 'target' | 'branches'>[]) => [
  ...new Set(
    steps.flatMap((step) => [
      ...(step.targetKind === 'agent' ? [step.target] : []),
      ...(step.targetKind === 'parallel' ? (step.branches ?? []) : []).flatMap((b) =>
        b.targetKind === 'agent' ? [b.target] : [],
      ),
    ]),
  ),
];
/** The steps with each fixed agent replaced by `to(agent)`; names and ids go both ways. */
export const retargetSteps = <T extends Pick<TeamStep, 'targetKind' | 'target' | 'branches'>>(
  steps: T[],
  to: (agent: string) => string,
): T[] =>
  steps.map((step) => ({
    ...step,
    target: step.targetKind === 'agent' ? to(step.target) : step.target,
    branches:
      step.targetKind === 'parallel'
        ? (step.branches ?? []).map((b) =>
            b.targetKind === 'agent' ? { ...b, target: to(b.target) } : b,
          )
        : null,
  }));

const repeated = (names: string[]) =>
  names.find((x, i) => names.findIndex((y) => y.toLowerCase() === x.toLowerCase()) !== i);

export const teamFileSchema = z
  .object({
    format: z.literal('crewfloor-team'),
    version: z.literal(1),
    name: label,
    description: z.string().trim().max(500).default(''),
    agents: z.array(teamAgentSchema).min(1).max(30),
    skills: z.array(teamSkillSchema).max(50).default([]),
    workflows: z.array(teamWorkflowSchema).max(20).default([]),
  })
  .strict()
  .superRefine((file, c) => {
    const issue = (path: (string | number)[], message: string) =>
      c.addIssue({ code: 'custom', path, message });
    const agents = new Map(file.agents.map((a) => [a.name, a]));
    for (const list of ['agents', 'skills', 'workflows'] as const) {
      const twice = repeated(file[list].map((x) => x.name));
      if (twice) issue([list], `"${twice}" is there twice`);
    }
    file.agents.forEach((agent, i) => {
      if (agent.role.toLowerCase() === 'ceo')
        issue(['agents', i, 'role'], 'The CEO cannot be part of a team file');
      const missing = agent.skills.find((x) => !file.skills.some((s) => s.name === x));
      if (missing) issue(['agents', i, 'skills'], `The skill "${missing}" is not in the file`);
      const seen = new Set([agent.name]);
      for (let boss = agent.reportsTo; boss; boss = agents.get(boss)?.reportsTo ?? null) {
        if (!agents.has(boss)) {
          issue(['agents', i, 'reportsTo'], `The manager "${boss}" is not in the file`);
          break;
        }
        if (seen.has(boss)) {
          issue(['agents', i, 'reportsTo'], 'Reporting lines cannot form a cycle');
          break;
        }
        seen.add(boss);
      }
    });
    file.skills.forEach((skill, i) => {
      try {
        if (parseSkill(skill.content).slug !== skill.name)
          issue(['skills', i, 'name'], 'The name differs from the one in the skill text');
      } catch (e) {
        issue(['skills', i, 'content'], e instanceof Error ? e.message : String(e));
      }
    });
    file.workflows.forEach((workflow, i) => {
      const stranger = workflowAgents(workflow.steps).find((x) => !agents.has(x));
      if (stranger) issue(['workflows', i], `The agent "${stranger}" is not in the file`);
      const steps = retargetSteps(workflow.steps, () => PLACEHOLDER);
      const full = workflowSchema.safeParse({ ...workflow, projectId: PLACEHOLDER, steps });
      for (const x of full.error?.issues ?? [])
        issue(
          ['workflows', i, ...x.path.map((p) => (typeof p === 'number' ? p : String(p)))],
          x.message,
        );
    });
  });
export type TeamFile = z.infer<typeof teamFileSchema>;

/** The file in the text, or an error a person can act on. */
export function readTeamFile(text: string): TeamFile {
  if (new TextEncoder().encode(text).length > TEAM_FILE_MAX)
    throw new Error('This file is larger than 1 MB');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('This file is damaged: it is not valid JSON');
  }
  const head = z.object({ format: z.string(), version: z.number() }).safeParse(raw);
  if (head.data?.format !== 'crewfloor-team') throw new Error('This is not a Crewfloor team file');
  if (head.data.version !== 1)
    throw new Error('This file was made by a newer Crewfloor. Update Crewfloor and try again');
  return teamFileSchema.parse(raw);
}

export type TeamFinding = { where: string; line: number; kind: 'key' | 'folder' };
const homeFolder = /(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)[^\s/\\]+/;
/** Where a text looks like it holds a key or names a folder of this computer. Never the text itself. */
export function teamFindings(file: TeamFile): TeamFinding[] {
  const found: TeamFinding[] = [];
  const walk = (value: unknown, where: string) => {
    if (typeof value === 'string')
      value.split('\n').forEach((text, i) => {
        if (redact(text) !== text) found.push({ where, line: i + 1, kind: 'key' });
        if (homeFolder.test(text)) found.push({ where, line: i + 1, kind: 'folder' });
      });
    else if (value && typeof value === 'object')
      for (const [key, x] of Object.entries(value)) {
        const name = x && typeof x === 'object' && 'name' in x ? String(x.name) : key;
        walk(
          x,
          Array.isArray(value) && name === key ? where : [where, name].filter(Boolean).join(' › '),
        );
      }
  };
  walk(file, '');
  return found;
}

/** A skill can carry hooks or preapproved tools, which run without asking. */
export function skillRunsCommands(content: string) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1] ?? '';
  return (
    /^\s*["']?(hooks|allowed[-_]?tools)["']?\s*:/im.test(front) || /!`|^\s*```!/m.test(content)
  );
}
/** The skill under another name; its text names it too. */
export const renameSkill = (content: string, name: string) =>
  content.replace(/^(---\r?\n(?:[\s\S]*?\n)?)name\s*:[^\r\n]*/, `$1name: ${name}`);

const order = ['deny', 'ask', 'allow'] as const;
const stricter = (a: Permissions, b: Permissions) =>
  Object.fromEntries(
    Object.entries(a).map(([k, level]) => {
      const other = b[k as keyof Permissions];
      return [k, order.indexOf(level) < order.indexOf(other) ? level : other];
    }),
  ) as Permissions;

/** What the install offers an import. `agents` are the working ones, `workflows` all of them. */
export type TeamContext = {
  agents: string[];
  workflows: string[];
  skills: { id: string; slug: string; content: string }[];
  connections: { id: string; kind: string }[];
  mcpServers: { id: string; name: string }[];
  plugins: { id: string; name: string; marketplace: string }[];
  permissionDefaults?: PermissionDefaults;
  commandRuleDefaults?: CommandRules;
};
export type TeamPlan = ReturnType<typeof planTeam>;

/** What an import would make here. The preview shows it and the import follows it. */
export function planTeam(file: TeamFile, ctx: TeamContext) {
  const taken = [...ctx.agents];
  const agents = file.agents.map((agent) => {
    const newName = proposeName(agent.name, taken);
    taken.push(newName);
    const defaults = permissionsFor(agent.runtime, ctx.permissionDefaults);
    const rules = ctx.commandRuleDefaults ?? emptyCommandRules;
    const deny = [...new Set([...rules.deny, ...agent.commandRules.deny])];
    const permissions = stricter(agent.permissions, defaults);
    const allow = agent.commandRules.allow.filter((x) => rules.allow.includes(x));
    // #285: a file cannot make a browser act without asking where outside tools ask.
    const browser = {
      ...agent.browser,
      withoutAsking: agent.browser.withoutAsking && defaults.external === 'allow',
    };
    const model = modelAllowed(agent.runtime, agent.model);
    const effort = agent.effort === null || effortAllowed(agent.runtime, agent.effort);
    const missing: string[] = [];
    if (!firstConnection(agent.runtime, ctx.connections))
      missing.push(`a connection for ${agent.runtime}`);
    const mcpServers = agent.mcpServers.map((x) => ({
      ...x,
      id: ctx.mcpServers.find((m) => m.name === x.name)?.id ?? null,
    }));
    const plugins = agent.plugins.map((name) => ({
      name,
      id: ctx.plugins.find((p) => `${p.name}@${p.marketplace}` === name)?.id ?? null,
    }));
    missing.push(...mcpServers.filter((x) => !x.id).map((x) => `the MCP server ${x.name}`));
    missing.push(...plugins.filter((x) => !x.id).map((x) => `the plugin ${x.name}`));
    return {
      agent,
      newName,
      /** Never more than this install's own defaults. */
      permissions,
      commandRules: { allow, deny },
      browser,
      /** With the file's own permissions; this install's never rules always stay. */
      own: {
        permissions: agent.permissions,
        commandRules: { allow: agent.commandRules.allow, deny },
        browser: agent.browser,
      },
      /** The file asks for more than the agent gets. */
      wider:
        allow.length < agent.commandRules.allow.length ||
        (agent.browser.mode !== 'off' && browser.withoutAsking !== agent.browser.withoutAsking) ||
        Object.entries(agent.permissions).some(
          ([k, v]) => permissions[k as keyof Permissions] !== v,
        ),
      model: model ? agent.model : (runtimeCatalog[agent.runtime].models[0] ?? ''),
      effort: effort ? agent.effort : null,
      fallback: !model || !effort,
      mcpServers,
      plugins,
      missing,
    };
  });
  const slugs = [...ctx.skills.map((x) => x.slug), ...file.skills.map((x) => x.name)];
  const skills = file.skills.map((skill) => {
    const mine = ctx.skills.find((x) => x.slug === skill.name);
    const same = mine?.content === skill.content;
    let copy = skill.name;
    for (let n = 2; mine && !same && slugs.includes(copy); n++)
      copy = `${skill.name.slice(0, 60)}-${n}`;
    slugs.push(copy);
    return {
      ...skill,
      mineId: mine?.id ?? null,
      state: same ? ('same' as const) : mine ? ('different' as const) : ('new' as const),
      /** Its name here when it is imported. */
      newName: copy,
      runsCommands: !same && skillRunsCommands(skill.content),
    };
  });
  const names = [...ctx.workflows];
  const workflows = file.workflows.map((workflow) => {
    const newName = proposeName(workflow.name, names, 100);
    names.push(newName);
    return { workflow, newName };
  });
  return { name: file.name, description: file.description, agents, skills, workflows };
}
/** A skill comes in by itself only when it is new here and runs nothing. */
export const skillNeedsChoice = (x: TeamPlan['skills'][number]) =>
  x.state === 'different' || x.runsCommands;

export const exportTeamSchema = z
  .object({
    name: label,
    description: z.string().trim().max(500).default(''),
    agentIds: z.array(z.guid()).max(30),
    workflowIds: z.array(z.guid()).max(20).default([]),
  })
  .strict()
  .refine((x) => x.agentIds.length + x.workflowIds.length > 0, 'Choose an agent or a workflow');
const content = z.string().max(TEAM_FILE_MAX, 'This file is larger than 1 MB');
export const previewTeamSchema = z.object({ content }).strict();
export const importTeamSchema = z
  .object({
    content,
    /** Where the workflows go; needed only when the file has some. */
    projectId: z.guid().nullable().default(null),
    /** Agents (names in the file) that take the file's own permissions and command rules. */
    ownPermissions: z.array(z.string()).max(30).default([]),
    /** What an agent may reach here: MCP server names and plugin names, per agent. */
    grants: z
      .array(
        z.object({ agent: z.string(), kind: z.enum(['mcp', 'plugin']), name: z.string() }).strict(),
      )
      .max(3000)
      .default([]),
    /** Skills to import although this install has another one of that name, or they run commands. */
    skills: z.array(z.string()).max(50).default([]),
  })
  .strict();
/** #17: skills of an extension's team to take in its version; `revision` is the library's, null = new. */
export const updateTeamSkillsSchema = z
  .object({
    skills: z
      .array(z.object({ name: z.string(), revision: z.number().int().nullable() }).strict())
      .min(1)
      .max(50),
  })
  .strict();
export type ImportTeam = z.infer<typeof importTeamSchema>;

/** The agent an import makes from its plan; `ids` are the ids its names got here. */
export function plannedAgent(
  plan: TeamPlan['agents'][number],
  choice: Pick<ImportTeam, 'ownPermissions' | 'grants'>,
  ids: {
    department: string | null;
    manager: string | null;
    connection: string | null;
    skills: string[];
  },
): AgentInput {
  const { agent } = plan;
  const { department: _d, skills: _s, mcpServers: _m, plugins: _p, ...fields } = agent;
  const rights = choice.ownPermissions.includes(agent.name) ? plan.own : plan;
  const granted = (kind: 'mcp' | 'plugin', name: string) =>
    choice.grants.some((x) => x.agent === agent.name && x.kind === kind && x.name === name);
  return agentSchema.parse({
    ...fields,
    name: plan.newName,
    departmentId: ids.department,
    reportsTo: ids.manager,
    connectionId: ids.connection,
    model: plan.model,
    effort: plan.effort,
    subagents: agent.subagents.map((x) =>
      x.model !== null && !modelAllowed(agent.runtime, x.model) ? { ...x, model: null } : x,
    ),
    permissions: rights.permissions,
    commandRules: rights.commandRules,
    browser: rights.browser,
    skillIds: ids.skills,
    mcpGrants: plan.mcpServers
      .filter((x) => x.id && granted('mcp', x.name))
      .map((x) => ({ serverId: x.id, tools: x.tools })),
    pluginIds: plan.plugins.filter((x) => x.id && granted('plugin', x.name)).map((x) => x.id),
  });
}
