import type { TransactionSql } from 'postgres';
import {
  agentSettingsSchema,
  effortAllowed,
  parseSkill,
  commandRuleTools,
  planFirstRuntimes,
  planPermissions,
  outsideTextPermissions,
  trimmedTools,
  worksIn,
  commandRuleRuntimes,
  type AcpAgent,
  type CommandRules,
  type Launch,
  type Permissions,
  type Provider,
  mcpAppServer,
  type McpAppId,
  type McpAppOptions,
  type RunMcpServer,
  type RunPlugin,
  type RunBrowser,
  type AgentBrowser,
  BROWSER_PLUGIN,
  BROWSER_FILES_PROMPT,
  BROWSER_PROOF_PROMPT,
} from '@crewfloor/shared';
import { configHash } from './config-hash.js';
import { ConflictError } from './errors.js';
import { paidBy, projectSignInRefusal, type Starter } from './own-sign-in.js';

/** The content each skill runs with: the pinned revision, else the current one. Throws if any is missing. */
export async function snapshotSkills(
  tx: TransactionSql,
  ids: string[],
  pins: Record<string, number>,
) {
  if (!ids.length) return [];
  const current = await tx<{ id: string; content: string; revision: number }[]>`
    SELECT id,content,revision FROM skills WHERE id IN ${tx(ids)}`;
  const pinned = ids.filter((id) => pins[id]);
  const old = pinned.length
    ? await tx<{ id: string; content: string; revision: number }[]>`
        SELECT skill_id AS id,content,revision FROM skill_revisions
        WHERE (skill_id,revision) IN (SELECT * FROM unnest(${pinned}::uuid[], ${pinned.map((id) => pins[id])}::int[]))`
    : [];
  const seen = new Set<string>();
  return ids.map((id) => {
    const row = (pins[id] ? old : current).find((x) => x.id === id);
    if (!row) throw new Error('One or more skills are missing');
    // A pinned old revision may carry an older name; the runner installs by the content's name.
    const { slug } = parseSkill(row.content);
    if (seen.has(slug)) throw new Error(`Two skills resolve to the name "${slug}"`);
    seen.add(slug);
    return { slug, content: row.content, revision: row.revision };
  });
}

/**
 * Effective host plugins: (light and available to all ∪ department ∪ agent grants) − the agent's
 * opt-outs, installed and enabled install-wide only. An agent with its own browser (#285) also gets
 * the plugin that drives it. Claude Code keys plugins by name, so one name loads once.
 */
async function effectivePlugins(
  tx: TransactionSql,
  agentId: string,
  departmentId: string | null,
  browser: RunBrowser | null,
) {
  const driver = browser ? BROWSER_PLUGIN : null;
  return tx<RunPlugin[]>`
    SELECT DISTINCT ON (p.name) p.name, p.path, p.version FROM host_plugins p
    WHERE p.installed AND p.enabled
      AND (p.name=${driver}
        OR (((p.global AND NOT p.heavy)
            OR p.id IN (SELECT plugin_id FROM agent_plugins WHERE agent_id=${agentId})
            OR p.id IN (SELECT plugin_id FROM department_plugins WHERE department_id=${departmentId}))
          AND p.id NOT IN (SELECT plugin_id FROM agent_disabled_plugins WHERE agent_id=${agentId})))
    ORDER BY p.name, p.marketplace`;
}

/**
 * Global library skills for Claude and Codex runs, less the agent's opt-outs. OpenRouter inlines
 * skill bodies in its system message, so globals would cost it every turn: it gets none.
 */
async function globalSkillIds(tx: TransactionSql, provider: Provider, agentId: string | null) {
  if (provider === 'openrouter') return [];
  const rows = await tx<{ id: string }[]>`
    SELECT id FROM skills WHERE global
      AND id NOT IN (SELECT skill_id FROM agent_disabled_skills WHERE agent_id=${agentId})
    ORDER BY slug`;
  return rows.map((x) => x.id);
}

/** settings.agents.toolSearch, `on` when unset: `auto` loads every schema up front below 10% of the window. */
async function toolSearchMode(tx: TransactionSql) {
  const [row] = await tx`SELECT value FROM settings WHERE key='agents'`;
  return row ? agentSettingsSchema.parse(row.value).toolSearch : 'on';
}

const withSkills = (launch: Launch, extra: string[]) => {
  const skillIds = [...new Set([...launch.skillIds, ...extra])];
  if (skillIds.length > 30) throw new Error('A run can load at most 30 skills');
  return skillIds;
};

/** An explicit level must be one the runtime offers; absent stays null (provider default). */
function checkedEffort(provider: Provider, effort: string | null | undefined) {
  if (!effort) return null;
  if (!effortAllowed(provider, effort))
    throw new Error(`Effort "${effort}" is not available for ${provider}`);
  return effort;
}

/**
 * #285: what the run gets of the agent's browser. A run that only plans has none; one with text
 * from outside in its prompt asks before each step, as for every other outside tool.
 */
function runBrowser(input: Launch, own: AgentBrowser): RunBrowser | null {
  if (own.mode === 'off' || input.planFirst) return null;
  return { withoutAsking: own.withoutAsking && !input.outsideText };
}

/** What an agent with a browser is told; an OpenRouter run has no folder to save a file in. */
const withBrowserRules = (instructions: string, own: AgentBrowser, provider: Provider) =>
  provider === 'openrouter'
    ? instructions
    : [instructions, BROWSER_FILES_PROMPT, own.proof && BROWSER_PROOF_PROMPT]
        .filter(Boolean)
        .join('\n\n');

/** The agent's permissions, narrowed for a run that plans, only reads or holds outside text. */
async function runPermissions(
  tx: TransactionSql,
  input: Launch,
  own: Permissions,
  readOnly?: boolean,
): Promise<Permissions> {
  let permissions = own;
  if (input.outsideText) {
    const [project] = await tx`SELECT run_in_place FROM projects WHERE id=${input.projectId}`;
    permissions = outsideTextPermissions(own, !!project?.run_in_place);
  }
  if (input.planFirst) return planPermissions(permissions);
  return readOnly ? { ...permissions, write: 'deny' } : permissions;
}

/**
 * Applies the launch's agent (directly or through a preset's migrated agent) to the request.
 * Without either, the launch is returned unchanged with empty instructions, as before agents.
 */
// #139: `readOnly` (a parallel step's branch) denies writing whatever the agent allows.
// #272: without `startedBy` a run on a person's own sign-in is refused on hosted; `inspect` only
// looks at what the agent would load and starts nothing.
export async function resolveLaunch(
  tx: TransactionSql,
  input: Launch,
  opts: { readOnly?: boolean; startedBy?: Starter; inspect?: true } = {},
) {
  const checkSignIn = async (kind?: string) => {
    const refusal = opts.inspect
      ? null
      : await projectSignInRefusal(tx, input.projectId, kind, opts.startedBy ?? null);
    if (refusal) throw new Error(refusal);
  };
  if (!input.agentId && !input.presetId) {
    if (input.planFirst) throw new Error('Plan first needs an agent');
    // Without an agent there are no permissions to narrow.
    if (input.outsideText) throw new Error('A run with text from a webhook needs an agent');
    if (!input.provider) throw new Error('Choose a provider or an agent');
    await checkSignIn();
    if (input.provider === 'openrouter')
      throw new Error('OpenRouter runs need an agent with an OpenRouter connection');
    if (input.provider === 'acp')
      throw new Error('ACP runs need an agent that names its ACP agent');
    checkedEffort(input.provider, input.effort);
    const launch = {
      ...input,
      skillIds: withSkills(input, await globalSkillIds(tx, input.provider, null)),
    };
    const skills = await snapshotSkills(tx, launch.skillIds, {});
    const hash = configHash({
      provider: input.provider,
      model: launch.model,
      effort: launch.effort,
      instructions: '',
      disallowedTools: [],
      toolSearch: null,
      skills,
      plugins: [],
      mcpServers: [],
      subagents: [],
    });
    return { launch, agentId: null, carry: { instructions: '', skills, configHash: hash } };
  }
  const [agent] = input.agentId
    ? await tx`SELECT * FROM agents WHERE id=${input.agentId}`
    : await tx`SELECT * FROM agents WHERE source_preset_id=${input.presetId!}`;
  if (!agent) throw new Error(input.agentId ? 'Agent not found' : 'Preset not found');
  if (agent.archived_at) throw new Error('Agent is archived');
  // Every run path resolves here, so an agent never runs outside its projects.
  if (!worksIn({ projectIds: agent.project_ids }, input.projectId))
    throw new ConflictError(`${agent.name} does not work in this project; see its Projects`);
  if (input.agentId && input.provider && input.provider !== agent.runtime)
    throw new Error(`This agent runs on ${agent.runtime}`);
  const skills =
    await tx`SELECT skill_id,revision FROM agent_skills WHERE agent_id=${agent.id} ORDER BY skill_id`;
  const subagents =
    await tx`SELECT slug,description,instructions,model,tools FROM agent_subagents WHERE agent_id=${agent.id} ORDER BY sort,slug`;
  // Effective grants: agent ∪ department, enabled servers only; NULL tools (all) on either side wins.
  const mcpRows = await tx<
    (RunMcpServer & {
      app: McpAppId | null;
      sealed: string | null;
      keyId: string | null;
      appOptions: Partial<McpAppOptions>;
      allowChanges: boolean;
    })[]
  >`
    WITH g AS (
      SELECT server_id,tools FROM agent_mcp_grants WHERE agent_id=${agent.id}
      UNION ALL
      SELECT server_id,tools FROM department_mcp_grants WHERE department_id=${agent.department_id}
    )
    SELECT m.name,m.transport,m.command,m.args,m.url,m.env_refs AS "envRefs",
      m.header_refs AS "headerRefs",m.bearer_token_ref AS "bearerTokenRef",
      m.app,encode(m.sealed_secret,'base64') AS sealed,m.key_id AS "keyId",
      m.app_options AS "appOptions",m.allow_changes AS "allowChanges",
      CASE WHEN bool_or(g.tools IS NULL) THEN NULL
        ELSE ARRAY(SELECT DISTINCT t FROM g g2, unnest(g2.tools) t WHERE g2.server_id=m.id ORDER BY t)
      END AS tools
    FROM g JOIN mcp_servers m ON m.id=g.server_id
    WHERE m.enabled
    GROUP BY m.id ORDER BY m.name`;
  // Migrated placeholders have no command or URL yet, and an app (#174) may not be signed in: the
  // run goes ahead without them.
  const configured = (m: (typeof mcpRows)[number]) =>
    m.app ? !!m.sealed : m.transport === 'http' ? !!m.url : !!m.command;
  const mcpServers: RunMcpServer[] = mcpRows
    .filter(configured)
    .map(({ app, sealed, keyId, appOptions, allowChanges, ...m }) => {
      if (!app) return m;
      const server = mcpAppServer(app, { server: appOptions.server ?? null }, allowChanges);
      return { ...m, signIn: { app, sealed: sealed!, keyId, server } };
    });
  const [connection] = agent.connection_id
    ? await tx`SELECT name,kind,credential_ref,base_url,encode(sealed_secret,'base64') AS sealed,key_id
      FROM connections WHERE id=${agent.connection_id}`
    : [];
  // Preset launches keep the launch form's provider and skill choices, as they did before agents.
  const viaPreset = !input.agentId;
  const provider = viaPreset && input.provider ? input.provider : (agent.runtime as Provider);
  await checkSignIn(paidBy(connection?.kind, provider));
  const launch: Launch = {
    ...input,
    provider,
    model: input.model || agent.model,
    // A legacy preset launch on another provider drops an agent level that provider lacks.
    effort: input.effort
      ? checkedEffort(provider, input.effort)
      : agent.effort && effortAllowed(provider, agent.effort)
        ? (agent.effort as string)
        : null,
    skillIds: viaPreset
      ? input.skillIds
      : [...new Set([...skills.map((x) => x.skill_id as string), ...input.skillIds])],
  };
  // Covers a preset launch whose form provider would put the agent on the other loop.
  for (const own of ['openrouter', 'acp'])
    if ((launch.provider === own) !== (agent.runtime === own))
      throw new Error(`This agent runs on ${agent.runtime}`);
  if (agent.runtime === 'openrouter' && connection?.kind !== 'openrouter_key')
    throw new Error('OpenRouter agents need an OpenRouter connection');
  launch.skillIds = withSkills(launch, await globalSkillIds(tx, provider, agent.id));
  const pins = Object.fromEntries(
    skills
      .filter((x) => x.revision !== null)
      .map((x) => [x.skill_id as string, x.revision as number]),
  );
  if (input.planFirst && !planFirstRuntimes.includes(provider))
    throw new Error('OpenRouter agents cannot plan first: they have no session to go on with');
  const claude = provider === 'claude';
  const permissions = await runPermissions(
    tx,
    input,
    agent.permissions as Permissions,
    opts.readOnly,
  );
  // #192: with outside text in the prompt, "always allow" rules do not count; "never" ones do.
  const commandRules: CommandRules = input.outsideText
    ? { ...(agent.command_rules as CommandRules), allow: [] }
    : (agent.command_rules as CommandRules);
  // #26: Claude Code Bash rules; denied ones join the deny list, allowed ones skip the inbox.
  const rules = claude ? commandRuleTools(permissions, commandRules) : { allowed: [], denied: [] };
  const browser = runBrowser(input, agent.browser as AgentBrowser);
  const lean = {
    instructions: browser
      ? withBrowserRules(agent.instructions, agent.browser, provider)
      : (agent.instructions as string),
    skills: await snapshotSkills(tx, launch.skillIds, pins),
    // Codex plugins are out of scope (#144); OpenRouter has no plugin runtime.
    plugins: claude
      ? [...(await effectivePlugins(tx, agent.id, agent.department_id, browser))]
      : [],
    // Only Claude runs take a tool deny list (--disallowedTools / disallowedTools).
    disallowedTools: claude
      ? [...trimmedTools(permissions, agent.extra_disabled_tools as string[]), ...rules.denied]
      : [],
    allowedTools: rules.allowed,
    browser,
    toolSearch: claude && (mcpServers.length || browser) ? await toolSearchMode(tx) : null,
  };
  return {
    launch,
    agentId: agent.id as string,
    carry: {
      ...lean,
      permissions,
      acpAgent: (agent.acp_agent as AcpAgent | null) ?? null,
      // #120: every runtime with a shell answers from the rules (decide()).
      commandRules: commandRuleRuntimes.includes(provider) ? commandRules : null,
      subagents: [...subagents],
      mcpServers,
      mcpUnconfigured: mcpRows.filter((m) => !configured(m)).map((m) => m.name),
      configHash: configHash({
        ...lean,
        provider,
        model: launch.model,
        effort: launch.effort,
        mcpServers,
        subagents: [...subagents],
      }),
      // The credential is named or sealed, never resolved here: only the runner can read it.
      connection: connection
        ? {
            name: connection.name,
            kind: connection.kind,
            credentialRef: connection.credential_ref,
            sealed: connection.sealed,
            keyId: connection.key_id,
            baseUrl: connection.base_url,
          }
        : null,
    },
  };
}
