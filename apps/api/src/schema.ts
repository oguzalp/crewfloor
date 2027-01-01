import {
  pgTable,
  uuid,
  text,
  timestamp,
  jsonb,
  bigserial,
  bigint,
  integer,
  boolean,
  uniqueIndex,
  index,
  unique,
  numeric,
  real,
  primaryKey,
  date,
  customType,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { getTableColumns, sql } from 'drizzle-orm';
import {
  LOCAL_TASK_SOURCE_ID,
  type AgentNoteState,
  type TaskPriority,
  type DeliverableState,
  type DeliveryState,
  type ExternalSessionEvent,
  type HeldPrice,
  type McpAppOptions,
  type MessageValue,
  type ModelProvider,
  type NotificationEvent,
  type NotificationFormat,
  type ScheduleWebhook,
  type WorkflowBranch,
  type PluginJob,
  type PluginResult,
  type AgentBrowser,
  noBrowser,
} from '@crewfloor/shared';
const id = () => uuid('id').primaryKey().defaultRandom();
const created = (name = 'created_at') =>
  timestamp(name, { withTimezone: true }).defaultNow().notNull();
const bytes = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
export const projects = pgTable('projects', {
  id: id(),
  name: text('name').notNull(),
  path: text('path').notNull(),
  createdBy: uuid('created_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
  // #67: unique with path; the database defaults it to the default runner (0046).
  runnerId: uuid('runner_id')
    .notNull()
    .default(sql`default_runner_id()`),
  mergePolicy: text('merge_policy').notNull().default('auto_after_review'),
  mergeMethod: text('merge_method').notNull().default('squash'),
  // #248: check names that must have succeeded on the head before the merge gate merges.
  requiredChecks: text('required_checks')
    .array()
    .notNull()
    .default(sql`'{}'`),
  // #178: bots whose review comments count at a merge step with a way back.
  reviewBots: text('review_bots')
    .array()
    .notNull()
    .default(sql`'{}'`),
  // #276: review results are posted on the pull request; off for projects older than that.
  reviewComments: boolean('review_comments').notNull().default(true),
  // #66: minutes the merge gate waits for running checks; 0 = refuse at once.
  checksTimeoutMinutes: integer('checks_timeout_minutes').notNull().default(60),
  autoConfirmPlans: boolean('auto_confirm_plans').notNull().default(false),
  planTaskLimit: integer('plan_task_limit').notNull().default(5),
  // #28: run in each new worktree before the agent starts; null = none.
  setupCommand: text('setup_command'),
  // #75: the GitHub or GitLab token connection the merge gate uses; null = the host variable.
  codeHostConnectionId: uuid('code_host_connection_id'),
  // #158: `creating` until the runner made a new project's folder, `failed` with the reason.
  folderStatus: text('folder_status').notNull().default('ready'),
  folderError: text('folder_error'),
  folderCheckedAt: timestamp('folder_checked_at', { withTimezone: true }),
  // #7: the repository address the runner cloned the folder from, without any secret.
  cloneUrl: text('clone_url'),
  cloneBranch: text('clone_branch'),
  // #7: fetch origin before a run's worktree is cut.
  fetchBase: boolean('fetch_base').notNull().default(false),
  // #158: runs work in the project's folder instead of a worktree each.
  runInPlace: boolean('run_in_place').notNull().default(false),
  createdAt: created(),
  // Archived by the user: out of pickers, no new runs; its runs, chats and workflows stay.
  archivedAt: timestamp('archived_at', { withTimezone: true }),
});
export const goals = pgTable('goals', {
  id: id(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  targetDate: date('target_date'),
  status: text('status').notNull().default('active'),
  // #154: the one project its tasks run in; null on goals made before this until their first run.
  projectId: uuid('project_id').references((): AnyPgColumn => projects.id, {
    onDelete: 'set null',
  }),
  createdAt: created(),
});
export const tasks = pgTable(
  'tasks',
  {
    id: id(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    status: text('status').notNull().default('new'),
    priority: text('priority').$type<TaskPriority>().notNull().default('none'),
    createdAt: created(),
    sourceId: uuid('source_id')
      .notNull()
      .default(LOCAL_TASK_SOURCE_ID)
      .references((): AnyPgColumn => taskSources.id),
    externalId: text('external_id'),
    externalUrl: text('external_url'),
    // #136: the source's own key (Linear ALP-12, GitHub #12, Jira KEY-12); NULL when it has none.
    externalKey: text('external_key'),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    goalId: uuid('goal_id').references((): AnyPgColumn => goals.id, { onDelete: 'set null' }),
    labels: text('labels').array().notNull().default([]),
    milestone: integer('milestone'),
    // #93: the tracker's last imported title, description and labels, and its priority when it
    // gives one (#227); null for local tasks.
    synced: jsonb('synced').$type<{
      title: string;
      description: string;
      labels: string[];
      priority?: TaskPriority;
    }>(),
    // #219: the status a tracker state without a mapping was counted as; no trigger starts on it.
    inferredStatus: text('inferred_status'),
    parentId: uuid('parent_id').references((): AnyPgColumn => tasks.id, { onDelete: 'set null' }),
    // Archived by the user: off the board, triggers and batches; runs and history stay (0055).
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('tasks_source_external').on(t.sourceId, t.externalId)],
);
export const runs = pgTable('runs', {
  id: id(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id),
  taskId: uuid('task_id').references(() => tasks.id),
  scheduleId: uuid('schedule_id'),
  provider: text('provider').notNull(),
  prompt: text('prompt').notNull(),
  status: text('status').notNull().default('queued'),
  // #272: the person whose start this is; their own sign-in may pay for it.
  startedBy: uuid('started_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
  input: jsonb('input').notNull(),
  sessionId: text('session_id'),
  worktree: text('worktree'),
  error: text('error'),
  createdAt: created(),
  updatedAt: created('updated_at'),
  agentId: uuid('agent_id').references(() => agents.id),
  // 'budget': blocked while queued, stopped by a budget once terminal.
  reason: text('reason'),
  // #17: what the run waits for, set with reason 'extension'.
  waitingFor: text('waiting_for'),
  // #100: when the provider limit that refused this run resets.
  limitedUntil: timestamp('limited_until', { withTimezone: true }),
  conversationId: uuid('conversation_id').references(() => conversations.id),
  // #286: archived by the user (finished runs only); out of the snapshot, still in usage.
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  // The root agent's final text (redacted, bounded), kept after event retention (#122).
  reply: text('reply'),
  // The level the root session event reported as sent; 'none' = no level was sent (#122).
  appliedEffort: text('applied_effort'),
  // The step verdict advance() used, 'pass' | 'fail' (#59); NULL = none or recorded before #59.
  verdict: text('verdict'),
  // #106: the reported step status ('success' | 'failed' | 'blocked') and the whole report.
  outcome: text('outcome'),
  report: jsonb('report'),
  // Merge runs (#174): the merged pull request that reverted this merge; NULL checked_at = never checked.
  revertedBy: text('reverted_by'),
  revertCheckedAt: timestamp('revert_checked_at', { withTimezone: true }),
  // #189: the last sign of life of a quiet run, and when the worker noticed; NULL = not quiet.
  quietSince: timestamp('quiet_since', { withTimezone: true }),
  quietAt: timestamp('quiet_at', { withTimezone: true }),
  // #284: when the retention time removed the run's pictures; NULL = it never had to.
  imagesRemovedAt: timestamp('images_removed_at', { withTimezone: true }),
});
/** #224: a message that waits for its run to end; `id` becomes the follow-up run's id. */
export const queuedMessages = pgTable('queued_messages', {
  runId: uuid('run_id')
    .primaryKey()
    .references(() => runs.id, { onDelete: 'cascade' }),
  id: uuid('id').notNull().unique().defaultRandom(),
  prompt: text('prompt').notNull(),
  model: text('model'),
  effort: text('effort'),
  sentBy: uuid('sent_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
  // Why it was not sent when the run completed.
  error: text('error'),
  createdAt: created(),
  updatedAt: created('updated_at'),
});
export const conversations = pgTable('conversations', {
  id: id(),
  agentId: uuid('agent_id')
    .notNull()
    .references(() => agents.id),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id),
  title: text('title').notNull(),
  createdAt: created(),
  updatedAt: created('updated_at'),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
});
export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(),
  provider: text('provider').notNull(),
  parentId: text('parent_id'),
  runId: uuid('run_id'),
  title: text('title').notNull(),
  path: text('path'),
  managed: boolean('managed').notNull().default(false),
  status: text('status').notNull().default('unknown'),
  evidence: text('evidence').notNull().default('history'),
  lastSeen: created('last_seen'),
  data: jsonb('data').notNull().default({}),
  // #284: removed by the user (external sessions only); a newer observation clears it.
  hiddenAt: timestamp('hidden_at', { withTimezone: true }),
});
export const events = pgTable(
  'events',
  {
    cursor: bigserial('cursor', { mode: 'number' }).primaryKey(),
    id: uuid('id').notNull().unique(),
    runId: uuid('run_id'),
    sourceId: text('source_id').notNull(),
    sequence: integer('sequence').notNull(),
    type: text('type').notNull(),
    data: jsonb('data').notNull(),
    at: created('at'),
  },
  (t) => [uniqueIndex('events_source_sequence').on(t.sourceId, t.sequence)],
);
// #236: external session content at activity or full capture level; see migration 0042.
export const externalSessionEvents = pgTable(
  'external_session_events',
  {
    id: id(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    kind: text('kind').notNull().$type<ExternalSessionEvent['kind']>(),
    toolName: text('tool_name'),
    toolUseId: text('tool_use_id'),
    text: text('text'),
    data: jsonb('data').notNull().default({}).$type<Record<string, unknown>>(),
    inputTokens: bigint('input_tokens', { mode: 'number' }),
    outputTokens: bigint('output_tokens', { mode: 'number' }),
    bytes: integer('bytes').notNull().default(0),
    // #242: retention counts from here; `at` is when the provider wrote the item.
    storedAt: created('stored_at'),
  },
  (t) => [uniqueIndex('external_session_events_session_seq').on(t.sessionId, t.seq)],
);
export const approvals = pgTable('approvals', {
  id: uuid('id').primaryKey(),
  runId: uuid('run_id')
    .notNull()
    .references(() => runs.id),
  request: jsonb('request').notNull(),
  decision: text('decision'),
  createdAt: created(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  // #13: null for automatic refusals and for decisions made before it was recorded.
  decidedBy: uuid('decided_by'),
});
// #10: one row per suite an agent reported with `report_tests`; a repeated suite replaces its row.
export const runTests = pgTable(
  'run_tests',
  {
    id: id(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    suite: text('suite').notNull(),
    passed: integer('passed').notNull(),
    failed: integer('failed').notNull(),
    skipped: integer('skipped').notNull().default(0),
    coverage: numeric('coverage', { precision: 5, scale: 2, mode: 'number' }),
    failures: jsonb('failures').$type<{ name: string; message?: string }[]>().notNull().default([]),
    command: text('command'),
    durationMs: integer('duration_ms'),
    reportedAt: timestamp('reported_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.runId, t.suite)],
);
export const commands = pgTable('commands', {
  id: id(),
  runId: uuid('run_id'),
  type: text('type').notNull(),
  payload: jsonb('payload').notNull(),
  status: text('status').notNull().default('pending'),
  createdAt: created(),
  // #67: set only when neither the run nor the default runner is the target (observe).
  runnerId: uuid('runner_id'),
});
export const skills = pgTable('skills', {
  id: id(),
  slug: text('slug').notNull().unique(),
  description: text('description').notNull(),
  content: text('content').notNull(),
  revision: integer('revision').notNull().default(1),
  source: text('source'),
  // Installed in every Claude and Codex run unless the agent opts out (#144).
  global: boolean('global').notNull().default(false),
  createdAt: created(),
});
export const skillRevisions = pgTable(
  'skill_revisions',
  {
    id: id(),
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id),
    revision: integer('revision').notNull(),
    content: text('content').notNull(),
    createdAt: created(),
  },
  (t) => [uniqueIndex('skill_revision_unique').on(t.skillId, t.revision)],
);
export const schedules = pgTable('schedules', {
  id: id(),
  name: text('name').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  data: jsonb('data').notNull(),
  // NULL: no time pattern, only its webhook address starts it (#192).
  nextAt: timestamp('next_at', { withTimezone: true }),
  createdAt: created(),
  agentId: uuid('agent_id').references((): AnyPgColumn => agents.id),
  // Routines only: each occurrence waits for an approval that expires at the next one.
  confirm: boolean('confirm').notNull().default(false),
  // #15: set when Crewfloor turns the schedule off (failed launch, archived project).
  disabledReason: text('disabled_reason'),
  // #192: the address's settings, its sealed secret (never returned) and the last refused message.
  webhook: jsonb('webhook').$type<ScheduleWebhook>(),
  webhookSecret: bytes('webhook_secret'),
  webhookRefused: text('webhook_refused').$type<'bad_signature' | 'stale' | 'no_secret'>(),
  webhookRefusedAt: timestamp('webhook_refused_at', { withTimezone: true }),
  // #272: its runs count as started by the person who last switched it on.
  switchedOnBy: uuid('switched_on_by').references((): AnyPgColumn => users.id, {
    onDelete: 'set null',
  }),
});
// #192: verified messages; `field_values` holds the chosen fields only while the message waits.
export const scheduleDeliveries = pgTable(
  'schedule_deliveries',
  {
    id: id(),
    scheduleId: uuid('schedule_id')
      .notNull()
      .references(() => schedules.id, { onDelete: 'cascade' }),
    dedupKey: text('dedup_key').notNull(),
    state: text('state').$type<DeliveryState>().notNull(),
    fieldValues: jsonb('field_values').$type<MessageValue[]>(),
    repeats: integer('repeats').notNull().default(0),
    runId: uuid('run_id').references(() => runs.id, { onDelete: 'set null' }),
    receivedAt: created('received_at'),
  },
  (t) => [index('schedule_deliveries_schedule').on(t.scheduleId, t.receivedAt)],
);
// Saved templates (#52); `data` is templateDataSchema: agent fields without the name.
export const agentTemplates = pgTable('agent_templates', {
  id: id(),
  name: text('name').notNull().unique(),
  description: text('description').notNull().default(''),
  data: jsonb('data').notNull(),
  createdAt: created(),
});
export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
});
export const departments = pgTable('departments', {
  id: id(),
  name: text('name').notNull().unique(),
  sort: integer('sort').notNull().default(0),
  createdAt: created(),
});
// Sealed keys travel as base64 (the envelope format) and are stored as bytes.
const sealedBytes = customType<{ data: string; driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: (value) => Buffer.from(value, 'base64'),
  fromDriver: (value) => Buffer.from(value).toString('base64'),
});
// #284: pictures a run's tools returned. Lists never select `content`.
export const runImages = pgTable('run_images', {
  id: id(),
  runId: uuid('run_id')
    .notNull()
    .references(() => runs.id, { onDelete: 'cascade' }),
  toolCallId: text('tool_call_id').notNull(),
  name: text('name'),
  page: text('page'),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  sha256: text('sha256').notNull(),
  content: bytes('content').notNull(),
  createdAt: created(),
});
// #159: one row per version of a file an agent handed over. Lists never select `content`.
export const deliverables = pgTable('deliverables', {
  id: id(),
  taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'cascade' }),
  runId: uuid('run_id')
    .notNull()
    .references(() => runs.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  version: integer('version').notNull(),
  title: text('title'),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  sha256: text('sha256').notNull(),
  content: bytes('content').notNull(),
  state: text('state').$type<DeliverableState>().notNull().default('waiting'),
  note: text('note'),
  decidedBy: uuid('decided_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  createdAt: created(),
});
export const connections = pgTable('connections', {
  id: id(),
  name: text('name').notNull().unique(),
  kind: text('kind').notNull(),
  credentialSource: text('credential_source').notNull().default('env'),
  credentialRef: text('credential_ref'),
  sealedSecret: sealedBytes('sealed_secret'),
  keyId: text('key_id'),
  secretHint: text('secret_hint'),
  baseUrl: text('base_url'),
  // #8: the App ID of a `github_app` connection; null for every other kind.
  appId: text('app_id'),
  // #9: one authorization of an `oauth` connection; a refresh keeps it, reconnecting replaces it.
  oauthGrant: uuid('oauth_grant'),
  oauthScopes: text('oauth_scopes'),
  tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
  // The last Test connection result (#219); cleared on every edit.
  accountLabel: text('account_label'),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  lastError: text('last_error'),
  createdAt: created(),
});
/** #9: one OAuth sign-in from "Connect with …" to its connection. */
export const oauthAttempts = pgTable('oauth_attempts', {
  id: id(),
  provider: text('provider').notNull(),
  status: text('status').notNull().default('starting'),
  // The callback's only credential, single use.
  state: text('state').unique(),
  authorizeUrl: text('authorize_url'),
  connectionId: uuid('connection_id'),
  // #174: a sign-in for an MCP app instead of a connection.
  mcpServerId: uuid('mcp_server_id'),
  allowChanges: boolean('allow_changes').notNull().default(false),
  error: text('error'),
  createdAt: created(),
});
// #100: a provider plan limit per sign-in or connection (`claude:local`, `connection:<id>`).
export const providerLimits = pgTable('provider_limits', {
  key: text('key').primaryKey(),
  provider: text('provider').notNull(),
  label: text('label').notNull(),
  status: text('status'),
  window: text('limit_window'),
  utilization: numeric('utilization', { precision: 6, scale: 2, mode: 'number' }),
  resetsAt: timestamp('resets_at', { withTimezone: true }),
  limitedUntil: timestamp('limited_until', { withTimezone: true }),
  updatedAt: created('updated_at'),
});
// #103: a provider's model list per runtime and connection (`claude:<id>`, `codex:local`).
export const modelCatalogs = pgTable('model_catalogs', {
  key: text('key').primaryKey(),
  runtime: text('runtime').notNull(),
  connectionId: uuid('connection_id').references(() => connections.id, { onDelete: 'cascade' }),
  models: jsonb('models').notNull().default([]),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }),
  lastError: text('last_error'),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  updatedAt: created('updated_at'),
});
// What routes return: the ciphertext stays in the database.
const { sealedSecret: _sealedSecret, ...connectionView } = getTableColumns(connections);
export { connectionView };
const usd = (name: string) => numeric(name, { precision: 12, scale: 4, mode: 'number' });
export const agents = pgTable('agents', {
  id: id(),
  name: text('name').notNull(),
  role: text('role').notNull().default('Agent'),
  departmentId: uuid('department_id').references(() => departments.id),
  reportsTo: uuid('reports_to').references((): AnyPgColumn => agents.id),
  // Empty = every project. A project an agent names cannot be deleted (project-archive.ts).
  projectIds: uuid('project_ids').array().notNull().default([]),
  runtime: text('runtime').notNull(),
  acpAgent: text('acp_agent'),
  connectionId: uuid('connection_id').references(() => connections.id),
  model: text('model').notNull().default(''),
  effort: text('effort'),
  instructions: text('instructions').notNull().default(''),
  permissions: jsonb('permissions').notNull(),
  // The monthly budget and its warning live in `budgets` (scope agent, period month).
  runCapUsd: usd('run_cap_usd'),
  maxConcurrentRuns: integer('max_concurrent_runs').notNull().default(1),
  voice: text('voice'),
  avatarColor: text('avatar_color').notNull().default('teal'),
  extraDisabledTools: text('extra_disabled_tools').array().notNull().default([]),
  commandRules: jsonb('command_rules').notNull().default({ allow: [], deny: [] }),
  suggestNotes: boolean('suggest_notes').notNull().default(true),
  browser: jsonb('browser').$type<AgentBrowser>().notNull().default(noBrowser),
  sourcePresetId: uuid('source_preset_id').unique(),
  archivedAt: timestamp('archived_at', { withTimezone: true }),
  createdAt: created(),
  updatedAt: created('updated_at'),
});
const agentRef = () =>
  uuid('agent_id')
    .notNull()
    .references(() => agents.id, { onDelete: 'cascade' });
// #191: a waiting note is a suggestion and in no run; `replaces` makes it a better text for a kept one.
export const agentNotes = pgTable('agent_notes', {
  id: id(),
  agentId: agentRef(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  state: text('state').$type<AgentNoteState>().notNull(),
  replaces: uuid('replaces').references((): AnyPgColumn => agentNotes.id, { onDelete: 'set null' }),
  runId: uuid('run_id').references(() => runs.id, { onDelete: 'set null' }),
  createdBy: uuid('created_by'),
  decidedBy: uuid('decided_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  createdAt: created(),
  updatedAt: created('updated_at'),
});
export const agentSubagents = pgTable(
  'agent_subagents',
  {
    id: id(),
    agentId: agentRef(),
    slug: text('slug').notNull(),
    description: text('description').notNull(),
    instructions: text('instructions').notNull(),
    model: text('model'),
    tools: text('tools').array(),
    sort: integer('sort').notNull().default(0),
  },
  (t) => [uniqueIndex('agent_subagents_agent_id_slug_key').on(t.agentId, t.slug)],
);
export const agentSkills = pgTable(
  'agent_skills',
  {
    agentId: agentRef(),
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id),
    // Pinned skill revision; NULL = latest.
    revision: integer('revision'),
  },
  (t) => [primaryKey({ columns: [t.agentId, t.skillId] })],
);
export const agentDisabledSkills = pgTable(
  'agent_disabled_skills',
  {
    agentId: agentRef(),
    skillId: uuid('skill_id')
      .notNull()
      .references(() => skills.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.agentId, t.skillId] })],
);
export const mcpServers = pgTable('mcp_servers', {
  id: id(),
  name: text('name').notNull().unique(),
  transport: text('transport').notNull().default('stdio'),
  command: text('command'),
  args: text('args').array().notNull().default([]),
  url: text('url'),
  envRefs: jsonb('env_refs').$type<Record<string, string>>().notNull().default({}),
  headerRefs: jsonb('header_refs').$type<Record<string, string>>().notNull().default({}),
  bearerTokenRef: text('bearer_token_ref'),
  // #174: an app from the list (`MCP_APPS`): its OAuth client, and its tokens or pasted token.
  app: text('app'),
  clientSecret: sealedBytes('client_secret'),
  clientKeyId: text('client_key_id'),
  sealedSecret: sealedBytes('sealed_secret'),
  keyId: text('key_id'),
  oauthGrant: uuid('oauth_grant'),
  oauthScopes: text('oauth_scopes'),
  tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
  accountLabel: text('account_label'),
  allowChanges: boolean('allow_changes').notNull().default(false),
  appOptions: jsonb('app_options').$type<Partial<McpAppOptions>>().notNull().default({}),
  enabled: boolean('enabled').notNull().default(true),
  source: text('source').notNull().default('manual'),
  health: text('health').notNull().default('unknown'),
  tools: text('tools').array(),
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  lastError: text('last_error'),
  lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
  createdAt: created(),
  updatedAt: created('updated_at'),
});
const mcpServerRef = () =>
  uuid('server_id')
    .notNull()
    .references(() => mcpServers.id);
export const agentMcpGrants = pgTable(
  'agent_mcp_grants',
  {
    agentId: agentRef(),
    serverId: mcpServerRef(),
    tools: text('tools').array(),
  },
  (t) => [primaryKey({ columns: [t.agentId, t.serverId] })],
);
export const departmentMcpGrants = pgTable(
  'department_mcp_grants',
  {
    departmentId: uuid('department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'cascade' }),
    serverId: mcpServerRef(),
    tools: text('tools').array(),
  },
  (t) => [primaryKey({ columns: [t.departmentId, t.serverId] })],
);
// Claude Code plugins on the runner host (#144); `contents` is pluginContentsSchema.
export const hostPlugins = pgTable(
  'host_plugins',
  {
    id: id(),
    name: text('name').notNull(),
    marketplace: text('marketplace').notNull(),
    version: text('version'),
    path: text('path').notNull(),
    contents: jsonb('contents').notNull(),
    heavy: boolean('heavy').notNull(),
    installed: boolean('installed').notNull().default(true),
    enabled: boolean('enabled').notNull().default(true),
    global: boolean('global').notNull().default(true),
    seenAt: created('seen_at'),
    // #4: from the last update check; the web app offers an update when it differs from `version`.
    latestVersion: text('latest_version'),
  },
  (t) => [unique().on(t.name, t.marketplace)],
);
/** #4: one `claude plugin …` step, asked for in the web app; its id is also the command's id. */
export const pluginJobs = pgTable('plugin_jobs', {
  id: uuid('id').primaryKey(),
  job: jsonb('job').$type<PluginJob>().notNull(),
  status: text('status').$type<'pending' | 'done' | 'failed'>().notNull().default('pending'),
  result: jsonb('result').$type<PluginResult>(),
  error: text('error'),
  createdAt: created(),
});
const pluginRef = () =>
  uuid('plugin_id')
    .notNull()
    .references(() => hostPlugins.id, { onDelete: 'cascade' });
export const agentPlugins = pgTable(
  'agent_plugins',
  { agentId: agentRef(), pluginId: pluginRef() },
  (t) => [primaryKey({ columns: [t.agentId, t.pluginId] })],
);
export const departmentPlugins = pgTable(
  'department_plugins',
  {
    departmentId: uuid('department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'cascade' }),
    pluginId: pluginRef(),
  },
  (t) => [primaryKey({ columns: [t.departmentId, t.pluginId] })],
);
export const agentDisabledPlugins = pgTable(
  'agent_disabled_plugins',
  { agentId: agentRef(), pluginId: pluginRef() },
  (t) => [primaryKey({ columns: [t.agentId, t.pluginId] })],
);
const rate = (name: string) => numeric(name, { precision: 12, scale: 6, mode: 'number' }).notNull();
export const priceBook = pgTable(
  'price_book',
  {
    id: id(),
    modelId: text('model_id').notNull(),
    validFrom: timestamp('valid_from', { withTimezone: true }).notNull(),
    inputUsdPerMTok: rate('input_usd_per_mtok'),
    outputUsdPerMTok: rate('output_usd_per_mtok'),
    cacheWriteUsdPerMTok: rate('cache_write_usd_per_mtok'),
    cacheWrite1hUsdPerMTok: rate('cache_write_1h_usd_per_mtok'),
    cacheReadUsdPerMTok: rate('cache_read_usd_per_mtok'),
    source: text('source').notNull(),
    // #204: the sync never replaces a person's price.
    origin: text('origin').$type<'seed' | 'sync' | 'person'>().notNull().default('person'),
    createdAt: created(),
  },
  (t) => [uniqueIndex('price_book_model_id_valid_from_key').on(t.modelId, t.validFrom)],
);
// #204: a removed model keeps its row, so a run on it does not bring it back.
export const workspaceModels = pgTable(
  'workspace_models',
  {
    id: id(),
    provider: text('provider').$type<ModelProvider>().notNull(),
    modelId: text('model_id').notNull(),
    name: text('name'),
    addedBy: text('added_by').$type<'person' | 'agent' | 'run'>().notNull(),
    heldPrice: jsonb('held_price').$type<HeldPrice>(),
    priceCheckedAt: timestamp('price_checked_at', { withTimezone: true }),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    createdAt: created(),
  },
  (t) => [uniqueIndex('workspace_models_provider_model_id_key').on(t.provider, t.modelId)],
);
const tokens = (name: string) => bigint(name, { mode: 'number' });
const money = (name: string) => numeric(name, { precision: 14, scale: 6, mode: 'number' });
export const runUsage = pgTable(
  'run_usage',
  {
    id: id(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id),
    source: text('source').notNull(),
    model: text('model').notNull(),
    inputTokens: tokens('input_tokens').notNull(),
    outputTokens: tokens('output_tokens').notNull(),
    cacheWriteTokens: tokens('cache_write_tokens'),
    cacheWrite1hTokens: tokens('cache_write_1h_tokens'),
    cacheReadTokens: tokens('cache_read_tokens'),
    reported: jsonb('reported').notNull(),
    priceBookId: uuid('price_book_id').references(() => priceBook.id),
    costUsd: money('cost_usd'),
    providerCostUsd: money('provider_cost_usd'),
    billing: text('billing').notNull(),
    eventId: uuid('event_id').notNull(),
    eventSequence: integer('event_sequence').notNull(),
    updatedAt: created('updated_at'),
  },
  (t) => [uniqueIndex('run_usage_run_id_source_model_key').on(t.runId, t.source, t.model)],
);
export const taskSources = pgTable('task_sources', {
  id: id(),
  name: text('name').notNull().unique(),
  kind: text('kind').notNull(),
  config: jsonb('config').notNull().default({}),
  connectionId: uuid('connection_id').references(() => connections.id),
  cursor: text('cursor'),
  nextSyncAt: created('next_sync_at'),
  syncIntervalMinutes: integer('sync_interval_minutes').notNull().default(5),
  syncStartedAt: timestamp('sync_started_at', { withTimezone: true }),
  // #53: the sync holding the lease; its pages echo it.
  syncLeaseId: uuid('sync_lease_id'),
  importMode: text('import_mode', { enum: ['filter', 'pick'] })
    .notNull()
    .default('filter'),
  syncedAt: timestamp('synced_at', { withTimezone: true }),
  lastError: text('last_error'),
  lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
  // #68: inbound webhooks; see migration 0048. The secrets are sealed (secret-box.ts).
  webhookSecret: bytes('webhook_secret'),
  webhookSecretSetAt: timestamp('webhook_secret_set_at', { withTimezone: true }),
  webhookPendingToken: bytes('webhook_pending_token'),
  webhookLastAt: timestamp('webhook_last_at', { withTimezone: true }),
  webhookStatus: text('webhook_status', { enum: ['ok', 'bad_signature', 'stale', 'no_secret'] }),
  webhookOkAt: timestamp('webhook_ok_at', { withTimezone: true }),
  createdAt: created(),
  // #287: archived = no sync, webhooks or write-back, hidden in Settings; its tasks stay.
  archivedAt: timestamp('archived_at', { withTimezone: true }),
});
export const taskSourceDeliveries = pgTable(
  'task_source_deliveries',
  {
    workspaceId: uuid('workspace_id').notNull(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => taskSources.id, { onDelete: 'cascade' }),
    deliveryId: text('delivery_id').notNull(),
    externalIds: text('external_ids').array().notNull().default([]),
    receivedAt: created('received_at'),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.sourceId, t.deliveryId] })],
);
// #179: webhooks that tell a person about approvals, failed runs and finished work.
export const notificationChannels = pgTable('notification_channels', {
  id: id(),
  name: text('name').notNull(),
  format: text('format').$type<NotificationFormat>().notNull(),
  // Sealed: the address can hold a secret.
  address: bytes('address').notNull(),
  events: text('events').array().$type<NotificationEvent[]>().notNull(),
  enabled: boolean('enabled').notNull().default(true),
  activeSince: created('active_since'),
  lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
  lastError: text('last_error'),
  lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
  createdAt: created(),
});
/** One row per webhook and item, so nothing is sent twice. */
export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    channelId: uuid('channel_id')
      .notNull()
      .references(() => notificationChannels.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    itemId: uuid('item_id').notNull(),
    state: text('state').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAt: created('next_at'),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.channelId, t.event, t.itemId] })],
);
export const taskSourceItems = pgTable(
  'task_source_items',
  {
    sourceId: uuid('source_id')
      .notNull()
      .references(() => taskSources.id, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.sourceId, t.externalId] })],
);
export const taskOutbox = pgTable('task_outbox', {
  id: id(),
  taskId: uuid('task_id')
    .notNull()
    .references(() => tasks.id, { onDelete: 'cascade' }),
  op: text('op').notNull(),
  payload: jsonb('payload').notNull(),
  key: text('key').unique(),
  attempts: integer('attempts').notNull().default(0),
  lastError: text('last_error'),
  doneAt: timestamp('done_at', { withTimezone: true }),
  createdAt: created(),
});
// #220: a task's tracker thread; see migration 0039.
export const taskComments = pgTable(
  'task_comments',
  {
    id: id(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    author: text('author').notNull(),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    origin: text('origin').notNull().default('tracker'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('task_comments_task_id_external_id_key').on(t.taskId, t.externalId)],
);
export const budgets = pgTable(
  'budgets',
  {
    id: id(),
    scope: text('scope').notNull(),
    scopeId: uuid('scope_id'),
    period: text('period').notNull(),
    limitUsd: usd('limit_usd').notNull(),
    warnPct: integer('warn_pct').notNull().default(80),
    createdAt: created(),
    updatedAt: created('updated_at'),
  },
  (t) => [unique().on(t.scope, t.scopeId, t.period).nullsNotDistinct()],
);
export const budgetReservations = pgTable(
  'budget_reservations',
  {
    id: id(),
    budgetId: uuid('budget_id')
      .notNull()
      .references(() => budgets.id, { onDelete: 'cascade' }),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id),
    periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
    capUsd: money('cap_usd').notNull(),
    amountUsd: money('amount_usd').notNull(),
    state: text('state').notNull(),
    override: boolean('override').notNull().default(false),
    updatedAt: created('updated_at'),
  },
  (t) => [uniqueIndex('budget_reservations_budget_id_run_id_key').on(t.budgetId, t.runId)],
);
// Workflows (#46): `trigger` is workflowTriggerSchema or NULL (API start only).
export const workflows = pgTable('workflows', {
  id: id(),
  name: text('name').notNull().unique(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id),
  trigger: jsonb('trigger'),
  enabled: boolean('enabled').notNull().default(false),
  // #272: what its trigger starts counts as started by the person who last switched it on.
  switchedOnBy: uuid('switched_on_by').references((): AnyPgColumn => users.id, {
    onDelete: 'set null',
  }),
  loopLimit: integer('loop_limit').notNull().default(3),
  // #215: NULL = worked out from the steps and the loop limit.
  maxDepth: integer('max_depth'),
  // Autonomous loops: steps never wait on a person (no questions, `ask` permissions refused).
  unattended: boolean('unattended').notNull().default(false),
  // #109: refused actions an unattended step may have before it stops as `blocked`.
  maxDenials: integer('max_denials').notNull().default(5),
  // #111: 'auto' lets Claude's auto mode decide what an unattended step would ask about.
  permissionReview: text('permission_review').notNull().default('deny'),
  // #222: set on the workflow Run goal makes for one agent; NULL = made or edited by a person.
  singleAgentId: uuid('single_agent_id').references(() => agents.id),
  createdAt: created(),
  updatedAt: created('updated_at'),
  // #285: archived = disabled and listed apart; instances stay as history.
  archivedAt: timestamp('archived_at', { withTimezone: true }),
});
export const workflowSteps = pgTable(
  'workflow_steps',
  {
    id: id(),
    workflowId: uuid('workflow_id')
      .notNull()
      .references(() => workflows.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    name: text('name').notNull(),
    targetKind: text('target_kind').notNull(),
    target: text('target').notNull(),
    promptTemplate: text('prompt_template').notNull(),
    transition: jsonb('transition').notNull(),
    approvalBefore: boolean('approval_before').notNull().default(false),
    // #139: a parallel step's branches; NULL on every other step.
    branches: jsonb('branches').$type<WorkflowBranch[] | null>(),
    // #133: where the step sits on the diagram; NULL = the computed layout.
    canvasX: real('canvas_x'),
    canvasY: real('canvas_y'),
  },
  (t) => [unique().on(t.workflowId, t.position), unique().on(t.workflowId, t.name)],
);
export const workflowInstances = pgTable(
  'workflow_instances',
  {
    id: id(),
    workflowId: uuid('workflow_id')
      .notNull()
      .references(() => workflows.id),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id),
    currentStepId: uuid('current_step_id').references(() => workflowSteps.id),
    // While waiting, still the previous step's run: the next start hands off from it.
    currentRunId: uuid('current_run_id').references(() => runs.id),
    status: text('status').notNull(),
    reason: text('reason'),
    error: text('error'),
    worktree: text('worktree'),
    startedBy: uuid('started_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    loops: jsonb('loops').notNull().default({}),
    depth: integer('depth').notNull().default(0),
    // #66: while waiting for checks, when the merge is tried again and when waiting stops.
    retryAt: timestamp('retry_at', { withTimezone: true }),
    checksDeadline: timestamp('checks_deadline', { withTimezone: true }),
    createdAt: created(),
    updatedAt: created('updated_at'),
  },
  // 0053: a task may run a workflow again once the earlier instance ended; one open per task.
  (t) => [index('workflow_instances_workflow_task').on(t.workflowId, t.taskId)],
);
export const handoffs = pgTable('handoffs', {
  id: id(),
  instanceId: uuid('instance_id')
    .notNull()
    .references(() => workflowInstances.id, { onDelete: 'cascade' }),
  // Unique per run, except one per branch into a parallel step (#139, partial indexes in 0077).
  fromRunId: uuid('from_run_id').references(() => runs.id),
  toStepId: uuid('to_step_id').references(() => workflowSteps.id),
  toRunId: uuid('to_run_id').references(() => runs.id),
  reason: text('reason').notNull(),
  payload: jsonb('payload').notNull().default({}),
  // #139: the branch of a parallel step this hand-off starts.
  parallelBranch: text('parallel_branch'),
  createdAt: created(),
});
/** #139: the current run of each branch per visit (instance depth) of a parallel step. */
export const workflowBranchRuns = pgTable(
  'workflow_branch_runs',
  {
    instanceId: uuid('instance_id')
      .notNull()
      .references(() => workflowInstances.id, { onDelete: 'cascade' }),
    stepId: uuid('step_id')
      .notNull()
      .references(() => workflowSteps.id),
    depth: integer('depth').notNull(),
    branch: text('branch').notNull(),
    position: integer('position').notNull(),
    runId: uuid('run_id')
      .notNull()
      .unique()
      .references(() => runs.id),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.instanceId, t.stepId, t.depth, t.branch] })],
);
export const taskDependencies = pgTable(
  'task_dependencies',
  {
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    // NULL until the referenced task is imported.
    dependsOnTaskId: uuid('depends_on_task_id').references(() => tasks.id, { onDelete: 'cascade' }),
    dependsOnRef: text('depends_on_ref').notNull(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.dependsOnRef] })],
);
// Personal tokens for the external MCP endpoint (#177); only the hash of a token is stored.
export const apiTokens = pgTable('api_tokens', {
  id: id(),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  prefix: text('prefix').notNull(),
  scopes: text('scopes').array().notNull(),
  createdAt: created(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  userId: uuid('user_id'),
});
export const users = pgTable('users', {
  id: id(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: created(),
  passwordChangedAt: created('password_changed_at'),
});
export const authSessions = pgTable('auth_sessions', {
  id: text('id').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: created(),
  lastSeenAt: created('last_seen_at'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  userAgent: text('user_agent'),
  ip: text('ip'),
});
// #66 (66a): one workspace for now; a role belongs to a membership, not to a user.
export const workspaces = pgTable('workspaces', {
  id: id(),
  name: text('name').notNull(),
  createdAt: created(),
});
export const memberships = pgTable(
  'memberships',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    createdAt: created(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);
export const auditLog = pgTable('audit_log', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  username: text('username').notNull(),
  // #83: the personal token behind a write made with one; null for the browser session.
  apiTokenId: uuid('api_token_id').references(() => apiTokens.id, { onDelete: 'set null' }),
  method: text('method').notNull(),
  path: text('path').notNull(),
  status: integer('status').notNull(),
  createdAt: created(),
});
// #66 (66b): one-time invite links; only the token's SHA-256 is stored.
export const invites = pgTable('invites', {
  id: id(),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  role: text('role').notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: created(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
});
// #67: a machine that runs agents. token_hash NULL = the control plane's RUNNER_TOKEN.
export const runners = pgTable('runners', {
  id: id(),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  tokenHash: text('token_hash').unique(),
  prefix: text('prefix'),
  // #269: a code that the runner's machine trades once for its token.
  setupCodeHash: text('setup_code_hash').unique(),
  setupExpiresAt: timestamp('setup_expires_at', { withTimezone: true }),
  // #272: whose Claude Code and Codex sign-ins this machine has; on hosted they pay for their runs only.
  signInOwnerId: uuid('sign_in_owner_id').references((): AnyPgColumn => users.id, {
    onDelete: 'set null',
  }),
  isDefault: boolean('is_default').notNull().default(false),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  health: jsonb('health'),
  createdAt: created(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
});
