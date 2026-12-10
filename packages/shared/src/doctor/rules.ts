import { measuredRules } from './measured';
import { claudeMdLong } from './project-files';
import type { DoctorThresholds } from './thresholds';
import type { DoctorAgent, DoctorFinding, DoctorSnapshot } from './types';

type Rule = (agent: DoctorAgent, t: DoctorThresholds) => DoctorFinding[];
const about = (agent: DoctorAgent) => ({ agentId: agent.id, agentName: agent.name });

/** Effective MCP tool schemas a run loads; servers with an unknown tool list are not guessed. */
export function mcpToolCount(agent: DoctorAgent) {
  let tools = 0;
  let unknownServers = 0;
  for (const grant of agent.mcp) {
    const count = grant.tools?.length ?? grant.serverTools;
    if (count === null) unknownServers += 1;
    else tools += count;
  }
  return { tools, servers: agent.mcp.length, unknownServers };
}

// Claude runs load schemas on demand unless tool search is off; Codex and OpenRouter always load all.
const mcpToolLoad: Rule = (agent, t) => {
  const count = mcpToolCount(agent);
  if (count.tools <= t.mcpTools || agent.toolSearch === 'auto' || agent.toolSearch === 'on')
    return [];
  const steps = ['Grant only the tools this agent needs (Agent editor → MCP servers).'];
  if (agent.runtime === 'claude')
    steps.unshift('Set MCP tool search to auto in Settings → Agents (applies to every agent).');
  return [
    {
      ruleId: 'mcp-tool-load',
      severity: 'warn',
      ...about(agent),
      title: `${count.tools} MCP tools load into every run`,
      evidence: { ...count, threshold: t.mcpTools },
      fix: { kind: 'manual', steps },
    },
  ];
};

const mcpGrantAll: Rule = (agent, t) =>
  agent.mcp
    .filter(
      (g) => g.tools === null && g.serverTools !== null && g.serverTools > t.grantAllServerTools,
    )
    .map((g) => ({
      ruleId: 'mcp-grant-all',
      severity: 'info',
      ...about(agent),
      title: `All ${g.serverTools} tools of ${g.server} are granted`,
      evidence: { server: g.server, serverTools: g.serverTools!, threshold: t.grantAllServerTools },
      fix: { kind: 'manual', steps: [`Pick the tools this agent uses from ${g.server}.`] },
    }));

const instructionsLong: Rule = (agent, t) =>
  agent.instructionsChars > t.instructionsChars
    ? [
        {
          ruleId: 'instructions-long',
          severity: 'warn',
          ...about(agent),
          title: `Instructions are ${agent.instructionsChars} characters`,
          evidence: { characters: agent.instructionsChars, threshold: t.instructionsChars },
          fix: {
            kind: 'manual',
            steps: ['Move detail the agent needs only sometimes into a skill.'],
          },
        },
      ]
    : [];

const skillDescriptionLong: Rule = (agent, t) =>
  agent.skills
    .filter((s) => s.description.length > t.skillDescriptionChars)
    .map((s) => ({
      ruleId: 'skill-description-long',
      severity: 'info',
      ...about(agent),
      title: `Skill ${s.slug} has a ${s.description.length}-character description`,
      evidence: {
        skill: s.slug,
        characters: s.description.length,
        threshold: t.skillDescriptionChars,
        description: s.description,
      },
      fix: { kind: 'manual', steps: [`Shorten the description of ${s.slug} in Skills.`] },
    }));

// Higher levels than these exist only to be chosen for one hard task, not as a default.
const heavyEfforts = ['xhigh', 'max', 'ultra'];
const effortMaxDefault: Rule = (agent) =>
  agent.effort && heavyEfforts.includes(agent.effort)
    ? [
        {
          ruleId: 'effort-max-default',
          severity: 'warn',
          ...about(agent),
          title: `Effort is ${agent.effort}`,
          evidence: { effort: agent.effort },
          fix: { kind: 'patch', patch: { effort: 'high' } },
        },
      ]
    : [];

const readOnlyTools = new Set([
  'Read',
  'Grep',
  'Glob',
  'LS',
  'NotebookRead',
  'WebFetch',
  'WebSearch',
]);
const heavyModel = (model: string) => /opus|fable/i.test(model);
// Claude only: Opus and Fable are Claude models, and a subagent without a model inherits its parent's.
const heavySubagent: Rule = (agent) =>
  agent.runtime !== 'claude' || !heavyModel(agent.model)
    ? []
    : agent.subagents
        .filter(
          (s) =>
            s.model === null && !!s.tools?.length && s.tools.every((x) => readOnlyTools.has(x)),
        )
        .map((s) => ({
          ruleId: 'heavy-subagent',
          severity: 'info',
          ...about(agent),
          title: `Read-only subagent ${s.slug} runs on ${agent.model}`,
          evidence: { subagent: s.slug, model: agent.model, tools: s.tools!.length },
          fix: { kind: 'subagent-model', slug: s.slug, model: 'haiku' },
        }));

const noRunCap: Rule = (agent) =>
  agent.runCapUsd === null && agent.budgetMonthlyUsd === null
    ? [
        {
          ruleId: 'no-run-cap',
          severity: 'info',
          ...about(agent),
          title: 'No run cap and no monthly budget; runs use the workspace default cap',
          evidence: { runCapUsd: 'none', budgetMonthlyUsd: 'none' },
          fix: {
            kind: 'manual',
            steps: ['Set a run cap or a monthly budget in the Agent editor.'],
          },
        },
      ]
    : [];

const agentRules: Rule[] = [
  mcpToolLoad,
  mcpGrantAll,
  instructionsLong,
  skillDescriptionLong,
  effortMaxDefault,
  heavySubagent,
  noRunCap,
  ...measuredRules,
];

function heavyPluginWide(snapshot: DoctorSnapshot, t: DoctorThresholds): DoctorFinding[] {
  return snapshot.departmentPlugins
    .filter((p) => p.agents > t.pluginWideAgents)
    .map((p) => ({
      ruleId: 'heavy-plugin-wide',
      severity: 'info',
      title: `Heavy plugin ${p.plugin} loads for ${p.agents} agents in ${p.department}`,
      evidence: {
        plugin: p.plugin,
        department: p.department,
        agents: p.agents,
        threshold: t.pluginWideAgents,
      },
      fix: {
        kind: 'manual',
        steps: [`Grant ${p.plugin} to the agents that need it, not to ${p.department}.`],
      },
    }));
}

/** Every finding, warnings first, then by agent name. */
export function doctorFindings(snapshot: DoctorSnapshot, t: DoctorThresholds): DoctorFinding[] {
  const findings = [
    ...snapshot.agents.flatMap((agent) => agentRules.flatMap((rule) => rule(agent, t))),
    ...heavyPluginWide(snapshot, t),
    ...claudeMdLong(snapshot, t),
  ];
  const rank = (f: DoctorFinding) => (f.severity === 'warn' ? 0 : 1);
  const name = (f: DoctorFinding) => f.agentName ?? f.projectName ?? '';
  return findings.sort((a, b) => rank(a) - rank(b) || name(a).localeCompare(name(b)));
}
