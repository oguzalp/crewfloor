import { z } from 'zod';
import { agentBrowserSchema, noBrowser } from './browser';
import { credentialCarrierSchema, keyIdSchema, sealedSecretSchema } from './sealed';
import { jiraSourceConfigSchema } from './task-sources';
import { gitlabBase } from './code-host';

export const runtimeSchema = z.enum(['claude', 'codex', 'openrouter', 'acp']);
export type Runtime = z.infer<typeof runtimeSchema>;
export const connectionKindSchema = z.enum([
  'anthropic_key',
  'openrouter_key',
  'claude_local_login',
  'codex_local_login',
  // Task source credentials; no runtime lists them, so agents cannot pick them.
  'github_token',
  // #8: a GitHub App (App ID + private key); the runner mints per-repository installation tokens.
  'github_app',
  // #75: merge requests on gitlab.com or a self-managed GitLab (`base_url`).
  'gitlab_token',
  // #76: pull requests on Bitbucket Cloud (API token or access token, Bearer).
  'bitbucket_token',
  'linear_key',
  'jira_token',
  'asana_token',
  'notion_token',
]);
export type ConnectionKind = z.infer<typeof connectionKindSchema>;

/**
 * `''` means the runtime's own default model. `models` is the built-in list, shown until the live
 * provider list arrives (#103, models.ts); any well-formed id is accepted, listed or not.
 */
export const runtimeCatalog: Record<
  Runtime,
  { models: readonly string[]; efforts: readonly string[]; connections: ConnectionKind[] }
> = {
  claude: {
    // Aliases and IDs from code.claude.com/docs/en/model-config and the Claude models overview (2026-12).
    models: [
      '',
      'fable',
      'opus',
      'sonnet',
      'haiku',
      'claude-fable-5-2',
      'claude-opus-5-6',
      'claude-opus-5-5',
      'claude-sonnet-5-6',
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
    ],
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    connections: ['anthropic_key', 'openrouter_key', 'claude_local_login'],
  },
  codex: {
    // Codex CLI 0.178 model/list (2026-12-17); gpt-5.5 stays for API-key sign-in only.
    models: [
      '',
      'gpt-6.3-astra',
      'gpt-6.2-astra',
      'gpt-6.2-sol',
      'gpt-6.1-sol',
      'gpt-6.1-terra',
      'gpt-6-astra',
      'gpt-6-luna',
      'gpt-5.5',
    ],
    // Supported levels vary by model; Codex clamps or rejects ones the model lacks.
    efforts: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    connections: ['codex_local_login'],
  },
  // Sent as `reasoning.effort` only to models that list `reasoning` (apps/runner/src/openrouter-models.ts).
  openrouter: {
    models: ['openrouter/auto'],
    efforts: ['low', 'medium', 'high'],
    connections: ['openrouter_key'],
  },
  // #114: an Agent Client Protocol coding agent (acpAgents). Model ids are the agent's own
  // (`openrouter/deepseek/deepseek-v4`); effort is sent only when the agent offers it.
  acp: {
    models: [''],
    efforts: ['low', 'medium', 'high'],
    connections: ['openrouter_key', 'anthropic_key'],
  },
};

/**
 * #114: ACP agents Crewfloor can launch. Profiles are code, never user input, so the runner only
 * starts a known command. `unattended` stays false until Crewfloor's refusals are proven binding.
 */
export const acpAgentSchema = z.enum(['opencode']);
export type AcpAgent = z.infer<typeof acpAgentSchema>;
export const acpAgents: Record<AcpAgent, { label: string; unattended: boolean }> = {
  opencode: { label: 'OpenCode', unattended: false },
};
export const effortAllowed = (runtime: Runtime, effort: string) =>
  runtimeCatalog[runtime].efforts.includes(effort);
/**
 * Any well-formed id (#103): provider lists change without a release, and a retired model must not
 * block editing. `''` (runtime default) is valid where the runtime has its own default.
 */
export function modelAllowed(runtime: Runtime, model: string) {
  if (model === '') return runtime !== 'openrouter';
  return model.length <= 200 && /^\S+$/.test(model);
}

const permissionLevel = z.enum(['allow', 'ask', 'deny']);
export const permissionsSchema = z
  .object({
    read: permissionLevel,
    write: permissionLevel,
    bash: permissionLevel,
    push: permissionLevel,
    merge: permissionLevel,
    external: permissionLevel,
  })
  .strict();
export type Permissions = z.infer<typeof permissionsSchema>;
export const defaultPermissions: Permissions = {
  read: 'allow',
  write: 'allow',
  bash: 'ask',
  push: 'deny',
  merge: 'deny',
  external: 'ask',
};
/** Editor defaults when an agent switches runtime; the connection is picked from what exists. */
export const runtimeDefaults: Record<Runtime, { model: string; permissions: Permissions }> = {
  claude: { model: '', permissions: defaultPermissions },
  codex: { model: '', permissions: { ...defaultPermissions, external: 'deny' } },
  // The OpenRouter loop has no file system or shell (DECISIONS 2026-11-22).
  acp: { model: '', permissions: defaultPermissions },
  openrouter: {
    model: 'openrouter/auto',
    permissions: {
      read: 'allow',
      write: 'deny',
      bash: 'deny',
      push: 'deny',
      merge: 'deny',
      external: 'ask',
    },
  },
};
export const permissionDefaultsSchema = z
  .object({
    claude: permissionsSchema,
    codex: permissionsSchema,
    openrouter: permissionsSchema,
    acp: permissionsSchema,
  })
  .partial()
  .strict();
export type PermissionDefaults = z.infer<typeof permissionDefaultsSchema>;

/** Built-in Claude tools a denied permission removes from the run, so their schemas cost nothing. */
const deniedTools: Partial<Record<keyof Permissions, string[]>> = {
  bash: ['Bash'],
  external: ['WebFetch', 'WebSearch'],
  write: ['Edit', 'Write', 'NotebookEdit'],
};
/** Sorted, de-duplicated tools a run leaves out: denied permissions plus the agent's extras. */
export function trimmedTools(permissions: Permissions, extra: string[] = []) {
  const denied = Object.entries(deniedTools).flatMap(([k, tools]) =>
    permissions[k as keyof Permissions] === 'deny' ? tools : [],
  );
  return [...new Set([...denied, ...extra])].sort();
}

/**
 * #26: Claude Code Bash rule bodies, passed through unchanged as `Bash(<rule>)`: `npm test:*`,
 * `git diff:*`, `sf:*`. Deny wins over allow; an allowed command never reaches the approval inbox.
 */
export const commandRuleSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^()\n]+$/, 'Write a rule like npm test:*, without parentheses');
export const commandRulesSchema = z
  .object({
    allow: z.array(commandRuleSchema).max(50).default([]),
    deny: z.array(commandRuleSchema).max(50).default([]),
  })
  .strict();
export type CommandRules = z.infer<typeof commandRulesSchema>;
export const emptyCommandRules: CommandRules = { allow: [], deny: [] };
/** #120: runtimes with a shell, whose runs answer commands from the agent's rules (decide()). */
export const commandRuleRuntimes: readonly Runtime[] = ['claude', 'codex', 'acp'];
/** #120: whether a run has any command rule at all. */
export const hasCommandRules = (rules: CommandRules | null | undefined) =>
  !!rules && rules.allow.length + rules.deny.length > 0;
/**
 * The `Bash(...)` rules a Claude run gets. With Run commands set to deny, Bash is removed and the
 * rules are ignored.
 */
export function commandRuleTools(permissions: Permissions, rules: CommandRules | undefined) {
  if (!rules || permissions.bash === 'deny') return { allowed: [], denied: [] };
  const bash = (list: string[]) => [...new Set(list)].sort().map((r) => `Bash(${r})`);
  return { allowed: bash(rules.allow), denied: bash(rules.deny) };
}
/** Commands an approval card never offers to always allow by prefix. */
const riskyCommands = new Set([
  'rm',
  'sudo',
  'su',
  'curl',
  'wget',
  'sf',
  'sfdx',
  'ssh',
  'scp',
  'chmod',
  'chown',
  'dd',
  'eval',
  'bash',
  'sh',
  'zsh',
  'env',
  'xargs',
]);
/**
 * The `<first word>:*` rule an approval card offers for a shell command, or null when the
 * command is risky, chained, or a push or merge.
 */
export function commandShortcut(command: string): string | null {
  const text = command.trim();
  if (!text || /[;&|`$<>\n]/.test(text)) return null;
  const word = text.split(/\s+/)[0];
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(word) || riskyCommands.has(word)) return null;
  if (/\b(push|merge)\b/.test(text)) return null;
  return `${word}:*`;
}

/** MCP tool search: `auto` loads schemas on demand only above 10% of the context window. */
export const toolSearchModeSchema = z.enum(['auto', 'on', 'off']);
export type ToolSearchMode = z.infer<typeof toolSearchModeSchema>;
export const agentSettingsSchema = z.object({ toolSearch: toolSearchModeSchema }).strict();
/** Saved Settings defaults for a new agent's runtime, else the built-in ones. */
export const permissionsFor = (runtime: Runtime, saved?: PermissionDefaults) =>
  saved?.[runtime] ?? runtimeDefaults[runtime].permissions;

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'Use a lowercase slug');
export const toolList = z
  .array(z.string().trim().min(1).max(200))
  .max(100)
  .nullable()
  .default(null);
export const subagentSchema = z.object({
  slug,
  description: z.string().trim().min(1).max(2000),
  instructions: z.string().max(30000).default(''),
  model: z.string().trim().min(1).max(200).nullable().default(null),
  tools: toolList,
});
export const mcpGrantSchema = z.object({
  serverId: z.guid(),
  tools: toolList,
});

// numeric(12,4) holds at most 8 integer digits.
const usd = z
  .number()
  .nonnegative('Budgets cannot be negative')
  .max(99999999)
  .nullable()
  .default(null);
const nullableId = z.guid().nullable().default(null);
export const agentFieldsSchema = z.object({
  name: z.string().trim().min(1).max(100),
  role: z.string().trim().min(1).max(100).default('Agent'),
  departmentId: nullableId,
  reportsTo: nullableId,
  /** The projects the agent works in; empty = every project. */
  projectIds: z.array(z.guid()).max(50).default([]),
  runtime: runtimeSchema,
  // #114: which ACP agent an `acp` agent launches; null for other runtimes.
  acpAgent: acpAgentSchema.nullable().default(null),
  connectionId: nullableId,
  model: z.string().trim().max(200).default(''),
  // New agents think at medium unless they choose otherwise (#144); null = the runtime default.
  effort: z.string().max(20).nullable().default('medium'),
  instructions: z.string().max(30000).default(''),
  permissions: permissionsSchema.default(defaultPermissions),
  budgetMonthlyUsd: usd,
  runCapUsd: usd,
  budgetWarnPct: z.number().int().min(1).max(100).default(80),
  maxConcurrentRuns: z.number().int().min(1).max(8).default(1),
  voice: z.string().trim().max(100).nullable().default(null),
  avatarColor: z.string().trim().min(1).max(32).default('teal'),
  subagents: z.array(subagentSchema).max(30).default([]),
  skillIds: z.array(z.guid()).max(30).default([]),
  /** Skill id → pinned revision. Absent = latest. Pins for skills not in skillIds are ignored. */
  skillPins: z.record(z.guid(), z.number().int().positive()).default({}),
  mcpGrants: z.array(mcpGrantSchema).max(50).default([]),
  /** Host plugins granted to this agent; light plugins available to all need no grant. */
  pluginIds: z.array(z.guid()).max(50).default([]),
  /** Host plugins this agent never loads, even when global or granted to its department. */
  disabledPluginIds: z.array(z.guid()).max(50).default([]),
  /** Global library skills this agent never loads. */
  disabledSkillIds: z.array(z.guid()).max(50).default([]),
  /** Built-in tools removed from every run beyond those its denied permissions remove. */
  extraDisabledTools: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
  /** #26: Bash rule bodies for Claude runs; see commandRulesSchema. */
  commandRules: commandRulesSchema.default(emptyCommandRules),
  /** #191: the agent may suggest notes; off, it still gets the ones it has. */
  suggestNotes: z.boolean().default(true),
  /** #285: the browser the agent's runs work with. */
  browser: agentBrowserSchema.default(noBrowser),
});
/** Longest agent name; the org chart cards are sized for it. */
export const agentNameMaxLength = 16;
const unique = (values: string[]) => new Set(values).size === values.length;
export const agentSchema = agentFieldsSchema.superRefine((a, c) => {
  const issue = (message: string, path: (string | number)[] = []) =>
    c.addIssue({ code: 'custom', message, path });
  // A refinement, not max(16): parseAgentUpdate tolerates it on migrated long names until renamed.
  if (a.name.length > agentNameMaxLength)
    issue(`Use a name of ${agentNameMaxLength} characters or fewer`, ['name']);
  if (a.runtime === 'acp' && a.acpAgent === null) issue('Choose an ACP agent', ['acpAgent']);
  if (a.runtime !== 'acp' && a.acpAgent !== null)
    issue('Only ACP agents choose an ACP agent', ['acpAgent']);
  if (!modelAllowed(a.runtime, a.model))
    issue(`Model "${a.model}" is not available for ${a.runtime}`, ['model']);
  a.subagents.forEach((sub, i) => {
    if (sub.model !== null && !modelAllowed(a.runtime, sub.model))
      issue(`Subagent model "${sub.model}" is not available for ${a.runtime}`, ['subagents', i]);
  });
  if (a.effort !== null && !effortAllowed(a.runtime, a.effort))
    issue(`Effort "${a.effort}" is not available for ${a.runtime}`, ['effort']);
  if (a.runCapUsd !== null && a.budgetMonthlyUsd !== null && a.runCapUsd > a.budgetMonthlyUsd)
    issue('The run cap cannot exceed the monthly budget');
  if (!unique(a.subagents.map((x) => x.slug))) issue('Subagent slugs must be unique');
  if (!unique(a.mcpGrants.map((x) => x.serverId))) issue('MCP servers must be unique');
  if (!unique(a.skillIds)) issue('Skills must be unique');
  if (!unique(a.projectIds)) issue('Projects must be unique', ['projectIds']);
  if (!unique(a.pluginIds)) issue('Plugins must be unique', ['pluginIds']);
  if (!unique(a.disabledPluginIds)) issue('Plugins must be unique', ['disabledPluginIds']);
  if (!unique(a.disabledSkillIds)) issue('Skills must be unique', ['disabledSkillIds']);
});
export type AgentInput = z.infer<typeof agentSchema>;

/** Whether an agent may work in a project; without a project yet, every agent may. */
export const worksIn = (agent: { projectIds?: string[] }, projectId: string | null | undefined) =>
  !projectId || !agent.projectIds?.length || agent.projectIds.includes(projectId);

/**
 * Validates `{ ...current, ...patch }`. Off-catalog values the patch leaves untouched (migrated
 * presets, models since dropped from the catalog) do not block edits to other fields.
 */
export function parseAgentUpdate(
  current: object,
  patch: Partial<z.infer<typeof agentFieldsSchema>>,
) {
  const merged = { ...current, ...patch };
  const result = agentSchema.safeParse(merged);
  if (result.success) return result.data;
  const kept = (key: PropertyKey) => !('runtime' in patch) && !(String(key) in patch);
  const blocking = result.error.issues.filter(
    (x) => !(x.code === 'custom' && x.path.length && kept(x.path[0])),
  );
  if (blocking.length) throw new z.ZodError(blocking);
  return agentFieldsSchema.parse(merged);
}

export const departmentSchema = z.object({
  name: z.string().trim().min(1).max(100),
  sort: z.number().int().min(0).max(10000).default(0),
});

const controlPlaneVariables = [
  'APP_TOKEN',
  'RUNNER_TOKEN',
  'DATABASE_URL',
  'TEST_DATABASE_URL',
  'CREWFLOOR_TOKEN',
  'CREWFLOOR_RUNNER_KEY',
];
// The name of a host environment variable, never the secret itself.
export const hostVariable = (example: string) =>
  z
    .string()
    .regex(/^[A-Z][A-Z0-9_]{0,63}$/, `Use an environment variable name such as ${example}`)
    .refine(
      (x) => !controlPlaneVariables.includes(x),
      'Crewfloor control-plane variables cannot be used',
    );
/** `env`: a host variable holds the key; `sealed`: the key was pasted and sealed to the runner (#219). */
export const credentialSourceSchema = z.enum(['env', 'sealed']);
export const connectionFieldsSchema = z.object({
  name: z.string().trim().min(1).max(100),
  kind: connectionKindSchema,
  credentialSource: credentialSourceSchema.default('env'),
  credentialRef: hostVariable('ANTHROPIC_API_KEY').nullable().default(null),
  sealedSecret: sealedSecretSchema.nullable().default(null),
  keyId: keyIdSchema.nullable().default(null),
  // The last four characters, computed in the browser, so the list can tell keys apart.
  secretHint: z.string().max(4).nullable().default(null),
  baseUrl: z.string().url().max(500).nullable().default(null),
  appId: z
    .string()
    .trim()
    .regex(/^\d{1,12}$/, 'The App ID is a number')
    .nullable()
    .default(null),
});
export const connectionSchema = connectionFieldsSchema.superRefine((x, c) => {
  const issue = (message: string) => c.addIssue({ code: 'custom', message });
  const sealedFields = x.sealedSecret !== null || x.keyId !== null || x.secretHint !== null;
  if (x.kind.endsWith('_local_login')) {
    if (x.credentialRef !== null || x.credentialSource !== 'env' || sealedFields)
      issue('Local sign-in connections have no credential reference');
  } else if (x.credentialSource === 'env') {
    if (x.credentialRef === null) issue('API key connections need a credential reference');
    if (sealedFields) issue('Environment variable connections hold no sealed key');
  } else {
    if (x.sealedSecret === null || x.keyId === null) issue('Paste the key to seal it');
    if (x.credentialRef !== null) issue('Sealed connections have no environment variable');
  }
  if ((x.kind === 'github_app') !== (x.appId !== null))
    issue(
      x.appId === null
        ? 'A GitHub App connection needs its App ID'
        : 'Only GitHub App connections have an App ID',
    );
  if (x.kind === 'gitlab_token' && !gitlabBase(x.baseUrl))
    issue('Use an https GitLab URL such as https://gitlab.example.com');
});

/** The `connection.test` runner command (#219): one "who am I" call with the connection's key. */
export const connectionTestCommandSchema = credentialCarrierSchema.extend({
  connectionId: z.guid(),
  appId: z.string().nullable().default(null),
  kind: connectionKindSchema,
  baseUrl: z.string().nullable(),
  // Jira needs a site and the account email; both come from a Jira task source on this connection.
  jira: jiraSourceConfigSchema.pick({ site: true, email: true }).nullable(),
});
export type ConnectionTestCommand = z.infer<typeof connectionTestCommandSchema>;
/** What the runner reports: an account label, or a one-line error without the key. */
export const connectionTestResultSchema = z.object({
  commandId: z.guid(),
  accountLabel: z.string().max(300).nullable(),
  error: z.string().max(1000).nullable(),
});
export type ConnectionTestResult = z.infer<typeof connectionTestResultSchema>;
