import { z } from 'zod';
import { CronExpressionParser } from 'cron-parser';
import { parse } from 'yaml';
import { taskPrioritySchema } from './task-priority';
import { taskStatusSchema } from './task-sources';
import { reviewBotsSchema } from './merge-feedback';
import {
  scheduleWebhookInputSchema,
  WEBHOOK_PROMPT_LIMIT,
  webhookPromptError,
} from './schedule-webhooks';
import type {
  AcpAgent,
  CommandRules,
  ConnectionKind,
  Permissions,
  subagentSchema,
  ToolSearchMode,
} from './agents';
import type { McpServerInput } from './mcp';
import type { McpSignIn } from './mcp-apps';
import type { RunPlugin } from './plugins';
import type { RunBrowser } from './browser';
import type { HistoryMessage } from './conversations';
import type { CredentialCarrier } from './sealed';
export * from './agents';
export * from './agent-notes';
export * from './browser';
export * from './models';
export * from './sealed';
export * from './agent-templates';
export * from './team-file';
export * from './budgets';
export * from './concurrency';
export * from './quiet-runs';
export * from './plan-first';
export * from './kill-switch';
export * from './mcp';
export * from './mcp-apps';
export * from './plugins';
export * from './plugin-jobs';
export * from './permissions';
export * from './usage';
export * from './usage-series';
export * from './my-models';
export * from './metrics';
export * from './maintenance';
export * from './task-priority';
export * from './task-sources';
export * from './tracker-query';
export * from './tracker-link';
export * from './goals';
export * from './workflows';
export * from './merge-feedback';
export * from './code-host';
export * from './review-comment';
export * from './open-pull';
export * from './github-app-setup';
export * from './oauth';
export * from './unattended';
export * from './batches';
export * from './platform';
export * from './deliverables';
export * from './run-images';
export * from './diff';
export * from './ceo';
export * from './ceo-tasks';
export * from './conversations';
export * from './api-tokens';
export * from './runners';
export * from './new-project';
export * from './clone-project';
export * from './auth';
export * from './doctor/types';
export * from './doctor/thresholds';
export * from './doctor/rules';
export * from './doctor/fix';
export * from './doctor/project-files';
export * from './external-sessions';
export * from './extensions';
export * from './patch';
export * from './questions';
export * from './notifications';
export * from './schedule-webhooks';

export const providerSchema = z.enum(['codex', 'claude', 'openrouter', 'acp']);
export type Provider = z.infer<typeof providerSchema>;
export const runStatuses = [
  'queued',
  'dispatching',
  'running',
  'waiting_approval',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
] as const;
export type RunStatus = (typeof runStatuses)[number];
export const terminal = (status: string) =>
  ['completed', 'failed', 'cancelled', 'interrupted'].includes(status);
export const active = (status: string) =>
  ['dispatching', 'running', 'waiting_approval'].includes(status);
export const taskSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(30000).default(''),
  status: taskStatusSchema.default('new'),
  priority: taskPrioritySchema.default('none'),
  goalId: z.guid().nullable().optional(),
  // #70: a local task's own labels (a tracker sets its tasks' labels); first spelling kept.
  labels: z
    .array(z.string().trim().min(1).max(50))
    .max(20)
    .transform((names) =>
      names.filter((n, i) => names.findIndex((m) => m.toLowerCase() === n.toLowerCase()) === i),
    )
    .default([]),
});
export const projectSchema = z.object({
  name: z.string().trim().min(1).max(100),
  path: z
    .string()
    .min(1)
    .max(2000)
    .refine((p) => p.startsWith('/') && !p.includes('\0'), 'Use an absolute project path'),
  // #67: absent = the default runner.
  runnerId: z.guid().optional(),
});
export const mergePolicySchema = z.enum(['auto_after_review', 'human']);
export const mergeMethodSchema = z.enum(['squash', 'merge', 'rebase']);
/** Check names as GitHub shows them; duplicates are dropped. */
export const requiredChecksSchema = z
  .array(z.string().trim().min(1).max(100))
  .max(20)
  .transform((names) => [...new Set(names)]);
export const projectMergeSchema = z
  .object({
    mergePolicy: mergePolicySchema,
    mergeMethod: mergeMethodSchema,
    requiredChecks: requiredChecksSchema,
    // #276: Crewfloor posts what a review step reports on the pull request.
    reviewComments: z.boolean(),
    // #178: bots whose review comments count when the merge step may send work back.
    reviewBots: reviewBotsSchema,
    // #66: 0 = refuse a merge while checks run, as before; at most a day.
    checksTimeoutMinutes: z.number().int().min(0).max(1440),
    autoConfirmPlans: z.boolean(),
    planTaskLimit: z.number().int().min(1).max(20),
    runnerId: z.guid(),
    // #75: a github_token or gitlab_token connection; null = the runner host's variable.
    codeHostConnectionId: z.guid().nullable(),
    // #158: false = a worktree per run, true = runs work in the project's own folder.
    runInPlace: z.boolean(),
    // #7: fetch origin before a run's worktree is cut.
    fetchBase: z.boolean(),
    // #28: an empty command clears it.
    setupCommand: z
      .string()
      .trim()
      .max(2000)
      .nullable()
      .transform((x) => x || null),
  })
  .partial()
  .strict()
  .refine((x) => Object.keys(x).length > 0, 'Nothing to change');
export const launchSchema = z
  .object({
    projectId: z.guid(),
    taskId: z.guid().nullable().optional(),
    // Optional only when an agent (or a preset's agent) decides the provider.
    provider: providerSchema.optional(),
    prompt: z.string().trim().min(1).max(60000),
    model: z.string().max(100).default(''),
    // Thinking level; null or absent = the agent's level, else the provider default (#122).
    effort: z.string().max(20).nullable().optional(),
    baseRef: z.string().max(200).default('HEAD'),
    skillIds: z.array(z.guid()).max(30).default([]),
    // Legacy: schedules saved before #119 resolve through agents.source_preset_id.
    presetId: z.guid().optional(),
    agentId: z.guid().optional(),
    // #188: the run writes a plan and changes nothing; approving it continues the session.
    planFirst: z.literal(true).optional(),
    // #192: the prompt holds text from a webhook, so the run asks before it reaches further.
    outsideText: z.literal(true).optional(),
  })
  .refine((x) => x.provider || x.agentId || x.presetId, 'Choose a provider or an agent');
function checkWebhook(
  v: { kind: string; webhook?: unknown; launch: { agentId?: string; prompt: string } },
  c: z.RefinementCtx,
) {
  const issue = (message: string) => c.addIssue({ code: 'custom', message });
  if (!v.webhook) {
    if (v.kind === 'webhook') issue('Say how the sender proves itself');
    return;
  }
  if (v.kind === 'once') issue('A one-time schedule cannot have a webhook address');
  if (!v.launch.agentId) issue('A schedule with a webhook address needs an agent');
  if (v.launch.prompt.length > WEBHOOK_PROMPT_LIMIT) issue(webhookPromptError);
}
export const scheduleSchema = z
  .object({
    name: z.string().min(1).max(100),
    // `webhook` (#192): no time pattern, only its own address starts it.
    kind: z.enum(['once', 'cron', 'webhook']),
    cron: z.string().max(100).default(''),
    timezone: z.string().default('UTC'),
    at: z.string().datetime().optional(),
    enabled: z.boolean().default(true),
    launch: launchSchema,
    // A routine: each occurrence files this task for the launch's agent and runs it.
    taskTemplate: z
      .object({
        title: z.string().trim().min(1).max(200),
        brief: z.string().max(30000).default(''),
      })
      .optional(),
    confirm: z.boolean().default(false),
    // #192: an address that starts it, alone or beside a time pattern.
    webhook: scheduleWebhookInputSchema.optional(),
  })
  .superRefine((v, c) => {
    checkWebhook(v, c);
    if ((v.taskTemplate || v.confirm) && !v.launch.agentId)
      c.addIssue({ code: 'custom', message: 'A routine needs an agent' });
    if (v.launch.planFirst)
      c.addIssue({ code: 'custom', message: 'Plan first is for a task you launch yourself' });
    if (v.confirm && !v.taskTemplate && !v.webhook)
      c.addIssue({ code: 'custom', message: 'Only a routine can ask for confirmation' });
    try {
      new Intl.DateTimeFormat('en', { timeZone: v.timezone });
      if (v.kind === 'cron') nextCron(v.cron, v.timezone);
      else if (v.kind === 'once' && !v.at)
        c.addIssue({ code: 'custom', message: 'A one-time schedule needs a date' });
    } catch {
      c.addIssue({ code: 'custom', message: 'Invalid cron expression or timezone' });
    }
  });
export function nextCron(expression: string, timezone: string, after = new Date()) {
  return CronExpressionParser.parse(expression, { tz: timezone, currentDate: after })
    .next()
    .toDate();
}
/** Cron occurrences in [from, to], oldest first, stopping after `limit`. */
export function cronOccurrences(
  expression: string,
  timezone: string,
  from: Date,
  to: Date,
  limit = 500,
) {
  if (to < from) return [];
  const it = CronExpressionParser.parse(expression, {
    tz: timezone,
    currentDate: new Date(from.getTime() - 1),
    endDate: to,
  });
  const out: Date[] = [];
  while (out.length < limit && it.hasNext()) out.push(it.next().toDate());
  return out;
}
/** The latest cron occurrence at or before `at`. */
export function prevCron(expression: string, timezone: string, at: Date) {
  return CronExpressionParser.parse(expression, {
    tz: timezone,
    currentDate: new Date(at.getTime() + 1),
  })
    .prev()
    .toDate();
}
export const eventSchema = z.object({
  id: z.guid(),
  runId: z.guid().nullable().default(null),
  sourceId: z.string().min(1).max(300),
  sequence: z.number().int().nonnegative(),
  type: z.enum([
    'status',
    'message',
    'tool',
    'usage',
    'approval',
    'artifact',
    'session',
    'error',
    'budget_warning',
    'budget_stopped',
    'approval_resolved',
    // #100: a provider's plan usage (status, window, utilization, reset) as the run saw it.
    'rate_limit',
    // An external MCP call (#177): every write and every refused call.
    'external',
  ]),
  data: z.record(z.string(), z.unknown()),
  at: z.string().datetime(),
});
export type AgentEvent = z.infer<typeof eventSchema>;
export type Launch = z.infer<typeof launchSchema>;
export interface Capabilities {
  launch: boolean;
  continue: boolean;
  cancel: boolean;
  approvals: boolean;
  skills: boolean;
  discovery: boolean;
  subagents: boolean;
}
export interface RunInput extends Launch {
  id: string;
  provider: Provider;
  path: string;
  sessionId?: string;
  skills: { slug: string; content: string }[];
  instructions?: string;
  // #191: this run's agent may suggest notes for its next runs in the project.
  suggestNotes?: boolean;
  worktree?: string;
  // Carried from the launch's agent; absent for launches without one.
  connection?: (CredentialCarrier & { kind: ConnectionKind; baseUrl: string | null }) | null;
  permissions?: Permissions;
  subagents?: z.infer<typeof subagentSchema>[];
  // Granted, enabled and complete registry servers (refs only); absent for launches without an agent.
  mcpServers?: RunMcpServer[];
  // Granted servers that are still placeholders without a command or URL; left out of the run.
  mcpUnconfigured?: string[];
  // Host plugins the agent may use (#144); Claude runs only, absent for launches without an agent.
  plugins?: RunPlugin[];
  // #285: the run has a browser of its own; absent when its agent has none.
  browser?: RunBrowser | null;
  // Built-in tools left out of a Claude run: denied permissions plus the agent's extras (#144).
  disallowedTools?: string[];
  // #26: the agent's `Bash(<rule>)` allow rules for a Claude run; they skip the approval inbox.
  allowedTools?: string[];
  // MCP tool search for Claude runs with granted servers; absent = the runtime default.
  toolSearch?: ToolSearchMode | null;
  // SHA-256 of the run's configuration (#144); equal hashes mean the same cacheable context.
  configHash?: string;
  // USD the run may spend, reserved against its budgets at dispatch (#39).
  budgetCapUsd?: number;
  // Capability token for the platform tools of this run only (#47); never in the provider's env.
  platformToken?: string;
  // #158: the project's runs work in its own folder, without a worktree.
  runInPlace?: boolean;
  // #7: fetch origin before the worktree is cut, as this connection or with the host's sign-in.
  fetchBase?: { connection: CredentialCarrier | null } | null;
  // #28: the project's setup command, run in a new worktree before the provider starts.
  setupCommand?: string | null;
  // Earlier chat turns an OpenRouter conversation replays after the system message (#122).
  history?: HistoryMessage[];
  // Steps of an unattended workflow: no questions, `ask` permissions refused (decide and go on).
  unattended?: boolean;
  // #106: a workflow step that reports a status; Claude runs return it as structured output.
  stepReport?: boolean;
  // #109: refused actions an unattended step may have before it stops as `blocked`.
  maxDenials?: number;
  // #111: an unattended Claude run in auto mode: the classifier decides what would ask.
  autoReview?: boolean;
  // #120: the agent's command rules, applied by decide() for every runtime with a shell.
  commandRules?: CommandRules | null;
  // #114: the ACP agent an `acp` run launches.
  acpAgent?: AcpAgent | null;
  // #139: a branch of a parallel step. Its agent may not write, and it shares the step's worktree
  // with the other branches (a shared folder lock instead of an exclusive one).
  readOnly?: boolean;
  // #8b: the project's GitHub App connection; the runner mints the run's own token from it.
  githubApp?: CredentialCarrier | null;
  // #77: the project's GitLab or Bitbucket OAuth connection; the run pushes with its token.
  codeHost?: CredentialCarrier | null;
  // Variables to set (string) or remove (null) for the agent: from extensions (#17), never secret,
  // and at run start the runner's own, such as the code host token (#8b).
  runEnv?: Record<string, string | null>;
}
export type RunMcpServer = Pick<
  McpServerInput,
  'name' | 'transport' | 'command' | 'args' | 'url' | 'envRefs' | 'headerRefs' | 'bearerTokenRef'
> & {
  tools: string[] | null;
  // #174: an app's sealed sign-in. The runner swaps it for its relay's address and `relayToken`.
  signIn?: McpSignIn;
  relayToken?: string;
  // #285: set by the runner: where the server starts, and whether each call comes to Crewfloor.
  cwd?: string;
  askEachCall?: boolean;
};
export interface AdapterContext {
  emit: (type: AgentEvent['type'], data: Record<string, unknown>) => Promise<void>;
  approve: (request: Record<string, unknown>) => Promise<boolean>;
  /**
   * Shows an AskUserQuestion request to the user and resolves with their answers, or null when
   * they dismiss it (#42). Optional: a context without it falls back to `approve`.
   */
  answer?: (request: Record<string, unknown>) => Promise<Record<string, string> | null>;
  // An unattended workflow step: questions and `ask` permissions are refused at once.
  unattended?: boolean;
  // #109: told about every refused action (a `deny`, or an `ask` refused while unattended).
  onDenied?: (action: string) => void;
  signal: AbortSignal;
}
export interface AgentAdapter {
  capabilities: Capabilities;
  run: (input: RunInput, context: AdapterContext) => Promise<void>;
}
export function parseSkill(content: string) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match) throw new Error('Skills need YAML frontmatter with name and description');
  const meta = z
    .object({
      name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
      description: z.string().min(1).max(2000),
    })
    .passthrough()
    .parse(parse(match[1]));
  return { slug: meta.name, description: meta.description };
}
// Everything redact returns is stored, and PostgreSQL text and jsonb refuse the NUL character
// (an agent that reads a binary file puts it in tool output), so it is dropped here too.
export function redact(value: unknown): any {
  if (typeof value === 'string')
    return (
      value
        .replaceAll('\0', '')
        .replace(
          /\b(?:sk-(?:ant-)?[\w-]{12,}|cf_run_[\w-]{20,}|lin_api_[A-Za-z0-9]{20,}|ATATT[\w=-]{20,}|[12]\/\d{4,}(?:\/\d{4,})?:[0-9a-f]{16,}|ntn_[A-Za-z0-9]{20,}|secret_[A-Za-z0-9]{30,}|(?:Bearer|Basic)\s+[\w.+/=-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|cf_pat_[\w-]{20,}|glpat-[\w-]{20,}|xox[a-z]-[\w-]{10,}|ya29\.[\w-]{20,}|AKIA[0-9A-Z]{16}\b|whsec_[A-Za-z0-9+/=]{20,})/g,
          '[REDACTED]',
        )
        .replace(
          /-----BEGIN ([A-Z ]{0,30})PRIVATE KEY-----(?:[\s\S]{0,10000}?-----END \1PRIVATE KEY-----|[^-]*)/g,
          '[REDACTED]',
        )
        // A password in an address: https://user:password@host
        .replace(/(:\/\/[^\s:/@]{0,200}:)[^\s/@]{1,500}@/g, '$1[REDACTED]@')
        .replace(/((?:api[_-]?key|token|password|secret)\s*[=:]\s*)[^\s,;]+/gi, '$1[REDACTED]')
    );
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k.replaceAll('\0', ''),
        /^(authorization|api[_-]?key|password|secret|access_token|refresh_token)$/i.test(k)
          ? '[REDACTED]'
          : redact(v),
      ]),
    );
  return value;
}
export function canTransition(from: string, to: string) {
  return !terminal(from) || from === to;
}
export function observationFresh(lastSeen: string, now = Date.now()) {
  return now - new Date(lastSeen).getTime() < 60000;
}

/**
 * A run's final diff may be larger than other events (#177), so a person can review all of it: one
 * per run, cut to stay well below the API body limit. The rest of the event is bounded as usual.
 */
export function boundDiffData(
  data: { text: string; truncated?: boolean } & Record<string, unknown>,
) {
  const clean = redact(data);
  const size = (text: string) => new TextEncoder().encode(JSON.stringify(text)).length;
  let text = clean.text;
  while (size(text) > 800000) text = text.slice(0, Math.floor(text.length * 0.7));
  const cut = text.length < clean.text.length || clean.truncated === true;
  // A long list of untracked names is in the diff already.
  const files = Array.isArray(clean.files) ? { files: clean.files.slice(0, 100) } : {};
  return { ...clean, ...files, text, ...(cut ? { truncated: true } : {}) };
}

/** Keep a single event safely below the API body limit without hiding approval details. */
export function boundEventData(type: AgentEvent['type'], data: Record<string, unknown>) {
  const clean = redact(data);
  const encoded = JSON.stringify(clean);
  if (new TextEncoder().encode(encoded).length <= 120000) return clean;
  if (type === 'approval')
    throw new Error('Provider permission request is too large to review safely');
  return {
    ...Object.fromEntries(
      Object.entries(clean)
        .filter(
          ([k, v]) =>
            [
              'status',
              'error',
              'worktree',
              'nativeId',
              'provider',
              'parentId',
              'title',
              'path',
              'root',
              'evidence',
              'kind',
              'threadId',
              'itemId',
            ].includes(k) && typeof v !== 'object',
        )
        .map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 256) : v]),
    ),
    truncated: true,
    ...(typeof clean.text === 'string'
      ? { text: clean.text.slice(0, 12000) }
      : { preview: encoded.slice(0, 12000) }),
  };
}
