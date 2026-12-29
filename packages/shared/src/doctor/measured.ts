import type { DoctorThresholds } from './thresholds';
import type { DoctorAgent, DoctorFinding, DoctorRun } from './types';

// Measured rules (#145b): only what completed runs recorded, and silent below `minRuns` of them.
type Rule = (agent: DoctorAgent, t: DoctorThresholds) => DoctorFinding[];
const about = (agent: DoctorAgent) => ({ agentId: agent.id, agentName: agent.name });
const heavyModel = (model: string) => /opus|fable/i.test(model);

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Runs that loaded the thing and kept their tool events, if enough of them never used it. */
function unusedIn(
  agent: DoctorAgent,
  t: DoctorThresholds,
  loaded: (r: DoctorRun) => boolean,
  used: (tools: NonNullable<DoctorRun['tools']>) => boolean,
) {
  const runs = agent.runs.filter((r) => r.tools && loaded(r));
  return runs.length >= t.minRuns && !runs.some((r) => used(r.tools!)) ? runs.length : 0;
}

const unusedMcpServer: Rule = (agent, t) =>
  agent.mcp.flatMap((grant): DoctorFinding[] => {
    const runs = unusedIn(
      agent,
      t,
      (r) => r.mcpServers.includes(grant.server),
      (tools) => tools.mcpServers.includes(grant.server),
    );
    if (!runs) return [];
    return [
      {
        ruleId: 'unused-mcp-server',
        severity: 'warn',
        ...about(agent),
        title: `MCP server ${grant.server} was not called in ${runs} runs`,
        evidence: { server: grant.server, runs },
        fix: grant.own
          ? { kind: 'remove-mcp-grant', server: grant.server }
          : { kind: 'manual', steps: [`Remove ${grant.server} from the department grants.`] },
      },
    ];
  });

// Claude only: Codex and OpenRouter report no skill invocation.
// shortcut: a skill typed as `/slug` in a prompt emits no Skill call; count prompts if it misfires.
const unusedSkill: Rule = (agent, t) =>
  agent.runtime !== 'claude'
    ? []
    : agent.skills
        .filter((s) => s.assigned)
        .flatMap((skill): DoctorFinding[] => {
          const runs = unusedIn(
            agent,
            t,
            (r) => r.skills.includes(skill.slug),
            (tools) => tools.skills.includes(skill.slug),
          );
          if (!runs) return [];
          return [
            {
              ruleId: 'unused-skill',
              severity: 'info',
              ...about(agent),
              title: `Skill ${skill.slug} was not invoked in ${runs} runs`,
              evidence: { skill: skill.slug, runs },
              fix: { kind: 'unassign-skill', slug: skill.slug },
            },
          ];
        });

const contextHeavy: Rule = (agent, t) => {
  const sizes = agent.runs.flatMap((r) =>
    r.baselineContextTokens === null ? [] : [r.baselineContextTokens],
  );
  if (sizes.length < t.minRuns) return [];
  const tokens = Math.round(median(sizes));
  if (tokens <= t.contextTokens) return [];
  const mcpTools = agent.mcp.reduce((n, g) => n + (g.tools?.length ?? g.serverTools ?? 0), 0);
  const steps = [
    `Trim what loads into every run: ${mcpTools} MCP tools, ${agent.instructionsChars} characters of instructions, ${agent.skills.length} skills.`,
  ];
  // Below 10% of the context window `auto` sends every tool schema up front, like `off`.
  if (mcpTools && (agent.toolSearch === 'auto' || agent.toolSearch === 'off'))
    steps.unshift('Set MCP tool search to On in Settings → Policies (applies to every agent).');
  return [
    {
      ruleId: 'context-heavy',
      severity: 'warn',
      ...about(agent),
      title: `Median starting context is ${tokens} tokens`,
      evidence: {
        medianTokens: tokens,
        runs: sizes.length,
        threshold: t.contextTokens,
        mcpTools,
        instructionsChars: agent.instructionsChars,
        skills: agent.skills.length,
      },
      fix: { kind: 'manual', steps },
    },
  ];
};

const cacheMisses: Rule = (agent, t) => {
  const hash = agent.runs[0]?.configHash;
  if (!hash) return [];
  const runs = agent.runs.filter(
    (r) => r.configHash === hash && !!r.inputTokens && r.cacheReadTokens !== null,
  );
  if (runs.length < t.minRuns) return [];
  const sum = (pick: (r: DoctorRun) => number) => runs.reduce((n, r) => n + pick(r), 0);
  const percent = Math.round((100 * sum((r) => r.cacheReadTokens!)) / sum((r) => r.inputTokens!));
  if (percent >= t.cacheHitPercent) return [];
  return [
    {
      ruleId: 'cache-misses',
      severity: 'warn',
      ...about(agent),
      title: `Cache hit is ${percent}% over ${runs.length} runs with the same configuration`,
      evidence: { cacheHitPercent: percent, runs: runs.length, threshold: t.cacheHitPercent },
      fix: {
        kind: 'manual',
        steps: [
          'The configuration did not change between these runs, so look for prompt content that differs per run, or runs spaced further apart than the provider keeps its cache.',
        ],
      },
    },
  ];
};

const heavyModelLightWork: Rule = (agent, t) => {
  if (agent.runtime !== 'claude' || !heavyModel(agent.model)) return [];
  const runs = agent.runs.filter(
    (r) => r.model === agent.model && r.tools && r.outputTokens !== null,
  );
  if (runs.length < t.minRuns) return [];
  const toolCalls = median(runs.map((r) => r.tools!.calls));
  const outputTokens = Math.round(median(runs.map((r) => r.outputTokens!)));
  if (toolCalls >= t.lightToolCalls || outputTokens >= t.lightOutputTokens) return [];
  return [
    {
      ruleId: 'heavy-model-light-work',
      severity: 'info',
      ...about(agent),
      title: `${agent.model} does light work: median ${toolCalls} tool calls, ${outputTokens} output tokens`,
      evidence: { model: agent.model, toolCalls, outputTokens, runs: runs.length },
      fix: { kind: 'patch', patch: { model: 'sonnet' } },
    },
  ];
};

export const measuredRules: Rule[] = [
  unusedMcpServer,
  unusedSkill,
  contextHeavy,
  cacheMisses,
  heavyModelLightWork,
];
