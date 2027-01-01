import { z } from 'zod';
import {
  githubAppSetupRequestSchema,
  oauthStartRequestSchema,
  acceptInviteSchema,
  addAgentNoteSchema,
  editAgentNoteSchema,
  keepAgentNoteSchema,
  agentFieldsSchema,
  agentMetricsQuerySchema,
  agentSchema,
  agentSettingsSchema,
  holdLabelsSchema,
  auditQuerySchema,
  backupFileSchema,
  batchCreateSchema,
  budgetInputSchema,
  budgetPolicySchema,
  budgetUpdateSchema,
  answerQuestionsSchema,
  ceoMessageSchema,
  changePasswordSchema,
  commandRulesSchema,
  concurrencySchema,
  quietRunsSchema,
  confirmPlanSchema,
  connectionFieldsSchema,
  connectionSchema,
  conversationListQuerySchema,
  conversationMessageSchema,
  conversationPatchSchema,
  createApiTokenSchema,
  createNotificationChannelSchema,
  notificationItemsQuerySchema,
  updateNotificationChannelSchema,
  createInviteSchema,
  departmentSchema,
  doctorFindingRefSchema,
  goalSchema,
  goalUpdateSchema,
  exportTeamSchema,
  hireSchema,
  importTeamSchema,
  updateTeamSkillsSchema,
  previewTeamSchema,
  killSwitchActionSchema,
  launchSchema,
  localCaptureSchema,
  loginSchema,
  mcpAccessSchema,
  mcpAppCreateSchema,
  mcpAppCredentialSchema,
  mcpServerFieldsSchema,
  mcpServerSchema,
  mcpSignInRequestSchema,
  memberRoleSchema,
  patchSchema,
  permissionDefaultsSchema,
  pluginAccessSchema,
  pluginJobSchema,
  pluginSettingsSchema,
  priceInputSchema,
  projectMergeSchema,
  cloneProjectSchema,
  newProjectSchema,
  projectSchema,
  questionAnswersSchema,
  runnerCreateSchema,
  runnerUpdateSchema,
  saveTemplateSchema,
  scheduleSchema,
  scheduleWebhookInputSchema,
  webhookAddressSchema,
  webhookSecretSchema,
  setupSchema,
  startConversationSchema,
  taskLinkImportSchema,
  taskSchema,
  taskSourceImportSchema,
  taskSourceInputSchema,
  taskSourcePatchSchema,
  trackerDiscoverSchema,
  trackerSearchSchema,
  usageQuerySchema,
  usageSeriesQuerySchema,
  workflowSchema,
  modelCatalogQuerySchema,
  modelPriceActionSchema,
  modelPricePolicySchema,
  myModelInputSchema,
  deliverableDecisionSchema,
  reviewSchema,
} from '@crewfloor/shared';
import { requiredRole, tokenScopeFor } from './roles.js';
import { archiveRunsSchema, runsPageQuerySchema } from './run-archive.js';
import { finishedQuerySchema, instancesQuerySchema } from './workflow-instances.js';
import { runEventsQuerySchema } from './run-events.js';
import { sessionEventsPageSchema } from './external-session-routes.js';
import { userCommentSchema } from './task-comments.js';
import { dependenciesSchema } from './task-dependencies.js';

/**
 * The REST API reference (#82). One entry per `/api/v1` route in `apps/api/src` except the
 * runner protocol (`/runner/*`); `tests/openapi.test.ts` fails when a route is missing here or an
 * entry names a route that does not exist. Bodies and queries reuse the schemas the routes parse.
 */
type Op = {
  summary: string;
  body?: z.ZodType;
  query?: z.ZodType;
  /** Mutating calls that need an `Idempotency-Key: <uuid>` header. */
  idempotent?: true;
  public?: true;
  /** Answers 202: queued for the runner. */
  queued?: true;
  /** Non-JSON response (server-sent events). */
  stream?: true;
  /** Non-JSON response (a file). */
  file?: true;
};
type Section = { tag: string; description: string; ops: Record<string, Op> };

const obj = z.object;
const sections: Section[] = [
  {
    tag: 'System',
    description: 'Health, the whole-office snapshot, live events, usage and metrics.',
    ops: {
      'GET /health': { summary: 'Liveness and database check', public: true },
      'GET /openapi.json': { summary: 'This OpenAPI document', public: true },
      'GET /state': {
        summary:
          'Office snapshot: projects, tasks, recent runs, approvals, agents, settings (what the web app loads)',
      },
      'GET /events': {
        summary:
          'Live event stream (text/event-stream). Resume with `Last-Event-ID` or `?after=<cursor>`; `?tail=N` starts N events back',
        stream: true,
        query: obj({
          after: z.coerce.number().int().min(0).optional(),
          tail: z.coerce.number().int().min(1).max(500).optional(),
        }),
      },
      'GET /usage': { summary: 'Usage and cost report', query: usageQuerySchema },
      'GET /usage/series': {
        summary: 'Usage per day, week or month by agent, model or runtime',
        query: usageSeriesQuerySchema,
      },
      'GET /metrics/agents': { summary: 'Per-agent run metrics', query: agentMetricsQuerySchema },
      'GET /extensions/{id}/team': {
        summary: "An extension's team file, and which of its skills changed since the import",
      },
      'POST /extensions/{id}/team/skills': {
        summary: "Take the extension's text for skills of its team",
        body: updateTeamSkillsSchema,
      },
      'GET /extensions': {
        summary: 'Extensions of this build; their own routes are under `/extensions/<id>`',
      },
      'POST /kill-switch': { summary: 'Pause or resume all work', body: killSwitchActionSchema },
    },
  },
  {
    tag: 'Auth',
    description: 'Browser sign-in, sessions and invites. API tokens cannot call these routes.',
    ops: {
      'GET /auth/status': { summary: 'Whether setup is needed and who is signed in', public: true },
      'POST /auth/setup': {
        summary: 'Create the first (owner) account with APP_TOKEN',
        public: true,
        body: setupSchema,
      },
      'POST /auth/login': {
        summary: 'Sign in; sets the session cookie',
        public: true,
        body: loginSchema,
      },
      'POST /auth/logout': { summary: 'End this session' },
      'POST /auth/password': { summary: 'Change your password', body: changePasswordSchema },
      'GET /auth/sessions': { summary: 'Your signed-in sessions' },
      'DELETE /auth/sessions/{id}': { summary: 'End one of your sessions' },
      'POST /auth/sessions/revoke-others': { summary: 'End every session but this one' },
      'GET /auth/invite/{token}': { summary: 'Check an invite link', public: true },
      'POST /auth/invite/{token}': {
        summary: 'Accept an invite and create an account',
        public: true,
        body: acceptInviteSchema,
      },
      'GET /audit': { summary: 'Audit log of writes, newest first', query: auditQuerySchema },
    },
  },
  {
    tag: 'Members',
    description: 'Workspace members and invites (owner only).',
    ops: {
      'GET /members': { summary: 'List members and their roles' },
      'PATCH /members/{userId}': { summary: "Change a member's role", body: memberRoleSchema },
      'DELETE /members/{userId}': { summary: 'Remove a member' },
      'GET /invites': { summary: 'List open invites' },
      'POST /invites': { summary: 'Create an invite link', body: createInviteSchema },
      'DELETE /invites/{id}': { summary: 'Withdraw an invite' },
    },
  },
  {
    tag: 'API tokens',
    description: 'Personal API tokens. Managed with the browser session only.',
    ops: {
      'GET /api-tokens': { summary: 'Your tokens (never the secret)' },
      'POST /api-tokens': {
        summary: 'Create a token; the response shows `token` once',
        body: createApiTokenSchema,
      },
      'DELETE /api-tokens/{id}': { summary: 'Revoke a token' },
    },
  },
  {
    tag: 'Notifications',
    description: 'Messages outside the app: webhooks (admins only) and what a browser shows.',
    ops: {
      'GET /notification-channels': { summary: 'List webhooks (never their address)' },
      'POST /notification-channels': {
        summary: 'Add a webhook: Slack, ntfy or JSON',
        body: createNotificationChannelSchema,
      },
      'PATCH /notification-channels/{id}': {
        summary: 'Change a webhook; without `address` the stored one stays',
        body: updateNotificationChannelSchema,
      },
      'DELETE /notification-channels/{id}': { summary: 'Delete a webhook' },
      'POST /notification-channels/{id}/test': {
        summary: 'Send a test message now; `error` says why it did not arrive',
      },
      'GET /notification-items': {
        summary: 'Approvals, failed runs and finished work since a moment',
        query: notificationItemsQuerySchema,
      },
    },
  },
  {
    tag: 'Projects',
    description: 'Projects (working folders on a runner host).',
    ops: {
      'POST /projects': { summary: 'Add a project', body: projectSchema },
      'POST /projects/new': {
        summary:
          'Start a project from nothing: the runner makes its folder, `achieve` its first goal',
        queued: true,
        body: newProjectSchema,
      },
      'POST /projects/clone': {
        summary: 'Add a project by cloning a Git repository on the runner host',
        queued: true,
        body: cloneProjectSchema,
      },
      'POST /projects/{id}/create-folder': {
        summary: "Ask the runner again to make a new project's folder or clone",
        queued: true,
      },
      'PATCH /projects/{id}': {
        summary: 'Change merge policy, runner and other project settings',
        body: projectMergeSchema,
      },
      'POST /projects/{id}/archive': { summary: 'Archive a project' },
      'POST /projects/{id}/unarchive': { summary: 'Restore an archived project' },
      'DELETE /projects/{id}': { summary: 'Delete a project' },
      'POST /projects/{id}/observe': {
        summary: 'Observe sessions in this project folder',
        queued: true,
        body: obj({ installHooks: z.boolean().optional() }),
      },
    },
  },
  {
    tag: 'Tasks',
    description: 'Tasks, comments, dependencies and archive. Tasks are listed in `GET /state`.',
    ops: {
      'POST /tasks': { summary: 'Create a task', body: taskSchema },
      'PATCH /tasks/{id}': {
        summary: 'Update a task (tracker tasks keep their title and description)',
        body: patchSchema(taskSchema),
      },
      'DELETE /tasks/{id}': { summary: 'Delete a task' },
      'POST /tasks/{id}/archive': { summary: 'Archive a task' },
      'POST /tasks/{id}/unarchive': { summary: 'Restore an archived task' },
      'POST /tasks/archive-done': { summary: 'Archive every done task' },
      'GET /tasks-archived': { summary: 'Archived tasks' },
      'GET /tasks/{id}/comments': { summary: "A task's comments" },
      'POST /tasks/{id}/comments': {
        summary: 'Comment on a task (`id` is your idempotency key)',
        body: userCommentSchema,
      },
      'GET /tasks/{id}/deliverables': {
        summary: 'Files agents handed over on a task, every version, without their content',
      },
      'GET /deliverables/{id}/content': {
        summary: "A deliverable's file: PNG, JPEG, GIF and WebP inline, the rest as an attachment",
        file: true,
      },
      'POST /deliverables/{id}/decision': {
        summary: 'Approve the newest version of a deliverable, or request changes with a note',
        body: deliverableDecisionSchema,
      },
      'GET /run-images/{id}/content': {
        summary: "A picture from a run's tool results: PNG, JPEG, GIF or WebP",
        file: true,
      },
      'GET /tasks/{id}/dependencies': { summary: "A task's blocking tasks" },
      'PUT /tasks/{id}/dependencies': {
        summary: "Replace a local task's blocking tasks",
        body: dependenciesSchema,
      },
      'GET /tasks/{id}/failed-pushes': { summary: 'Tracker updates that failed for this task' },
      'POST /tasks/{id}/retry-pushes': { summary: 'Retry failed tracker updates for this task' },
    },
  },
  {
    tag: 'Goals',
    description: 'Goals that group tasks.',
    ops: {
      'GET /goals': { summary: 'List goals' },
      'POST /goals': { summary: 'Create a goal', body: goalSchema },
      'PATCH /goals/{id}': { summary: 'Update a goal', body: goalUpdateSchema },
      'DELETE /goals/{id}': { summary: 'Delete a goal' },
    },
  },
  {
    tag: 'Runs',
    description: 'Agent runs: start, continue, retry, cancel, approvals and archive.',
    ops: {
      'POST /runs': { summary: 'Start a run', body: launchSchema, idempotent: true },
      'GET /runs/{id}': {
        summary:
          'A run with its last 1000 events, usage, decided approvals, reported tests, deliverables and pictures',
      },
      'GET /runs/{id}/events': {
        summary: "A run's events before a cursor, 1000 at a time, oldest first",
        query: runEventsQuerySchema,
      },
      'GET /runs/{id}/session': {
        summary: "The runs that share the run's provider session, oldest first",
      },
      'GET /runs-page': { summary: 'Runs newest first, paged', query: runsPageQuerySchema },
      'GET /runs-archived': { summary: 'Archived runs' },
      'POST /runs/{id}/cancel': { summary: 'Cancel a run' },
      'POST /runs/{id}/continue': {
        summary: 'Continue a finished managed session with a new prompt',
        body: obj({ prompt: z.string().trim().min(1).max(60000) }),
        idempotent: true,
      },
      'PUT /runs/{id}/message': {
        summary:
          'Keep a message on a working run; it is sent as the follow-up when the run completes',
        body: conversationMessageSchema,
      },
      'DELETE /runs/{id}/message': { summary: 'Remove the message that waits on a run' },
      'POST /runs/{id}/message/send': {
        summary: 'Send the message of a run that ended without sending it',
      },
      'POST /runs/{id}/review': {
        summary:
          "Send notes on a finished run's diff to its agent, or to the task when it cannot continue",
        body: reviewSchema,
        idempotent: true,
      },
      'POST /runs/{id}/retry': { summary: 'Retry a failed run', idempotent: true },
      'POST /runs/{id}/archive': { summary: 'Archive a run' },
      'POST /runs/{id}/unarchive': { summary: 'Restore an archived run' },
      'POST /runs/archive': {
        summary: 'Archive the given runs; ones that are not finished stay',
        body: archiveRunsSchema,
      },
      'POST /runs/archive-finished': {
        summary: 'Archive every finished run',
        body: obj({ projectId: z.guid().optional() }),
      },
      'POST /approvals/{id}': {
        summary: 'Allow or deny a pending approval, or answer its questions',
        body: obj({
          decision: z.enum(['allow', 'deny']),
          always: z.literal(true).optional(),
          alwaysCommand: z.literal(true).optional(),
          sendBack: z.literal(true).optional(),
          answers: questionAnswersSchema.optional(),
        }),
      },
    },
  },
  {
    tag: 'Batches',
    description: 'Backlog batches: an ordered set of tasks run with limited parallelism.',
    ops: {
      'GET /batches': { summary: 'List batches' },
      'POST /batches': {
        summary: 'Preview a batch; `start: true` starts it',
        body: batchCreateSchema,
      },
      'GET /batches/{id}': { summary: 'A batch and its items' },
      'POST /batches/{id}/{action}': { summary: 'start, pause, resume or cancel a batch' },
      'DELETE /batches': { summary: 'Delete every done or cancelled batch' },
      'DELETE /batches/{id}': { summary: 'Delete a done or cancelled batch' },
    },
  },
  {
    tag: 'Workflows',
    description: 'Workflow definitions and their instances.',
    ops: {
      'GET /workflows': { summary: 'List workflows' },
      'POST /workflows': { summary: 'Create a workflow', body: workflowSchema },
      'GET /workflows/{id}': { summary: 'A workflow with its steps' },
      'PUT /workflows/{id}': { summary: 'Replace a workflow', body: workflowSchema },
      'DELETE /workflows/{id}': { summary: 'Delete a workflow' },
      'POST /workflows/{id}/archive': { summary: 'Archive a workflow' },
      'POST /workflows/{id}/unarchive': { summary: 'Restore an archived workflow' },
      'POST /workflows/{id}/enable': { summary: 'Enable a workflow' },
      'POST /workflows/{id}/disable': { summary: 'Disable a workflow' },
      'GET /workflows/{id}/instances': {
        summary: "A workflow's instances",
        query: instancesQuerySchema,
      },
      'GET /workflows/{id}/instances/{iid}': { summary: 'One instance with its hand-offs' },
      'GET /workflows/{id}/finished': {
        summary: 'The tasks that finished a workflow, last finished first, paged',
        query: finishedQuerySchema,
      },
      'POST /workflows/{id}/instances': {
        summary: 'Start the workflow on a task',
        body: obj({ taskId: z.guid() }),
      },
      'POST /workflows/{id}/instances/{iid}/cancel': { summary: 'Cancel an instance' },
    },
  },
  {
    tag: 'Conversations',
    description: 'Chat conversations with agents, and the CEO planner.',
    ops: {
      'GET /conversations': { summary: 'List conversations', query: conversationListQuerySchema },
      'POST /conversations': {
        summary: 'Start a conversation',
        body: startConversationSchema,
        idempotent: true,
      },
      'GET /conversations/{id}': { summary: 'A conversation with its turns' },
      'PATCH /conversations/{id}': {
        summary: 'Rename or archive a conversation',
        body: conversationPatchSchema,
      },
      'POST /conversations/{id}/messages': {
        summary: 'Send a message',
        body: conversationMessageSchema,
        idempotent: true,
      },
      'POST /ceo/messages': { summary: 'Ask the CEO to plan work', body: ceoMessageSchema },
      'GET /ceo/plans': { summary: 'CEO plans' },
      'GET /ceo/plans/{id}/goal-preview': {
        summary: 'Tasks a goal plan would run and skip with ?workflowId=',
      },
      'POST /ceo/plans/{id}/confirm': {
        summary: 'Create the planned tasks',
        body: confirmPlanSchema,
      },
      'POST /ceo/plans/{id}/dismiss': { summary: 'Dismiss a plan' },
      'POST /ceo/plans/{id}/undo': { summary: 'Undo a confirmed plan' },
      'POST /ceo/plans/{id}/answer': {
        summary: "Answer the CEO's questions about a new project",
        body: answerQuestionsSchema,
      },
      'POST /ceo/plans/{id}/retry': { summary: 'Let the CEO try a new project again' },
    },
  },
  {
    tag: 'Agents',
    description: 'Agents, templates, departments and connections.',
    ops: {
      'GET /agents': { summary: 'List agents' },
      'POST /agents': { summary: 'Create an agent', body: agentSchema },
      'POST /agents/hire': { summary: 'Hire agents from templates', body: hireSchema },
      'POST /agent-templates': { summary: 'Save an agent as a template', body: saveTemplateSchema },
      'POST /teams/export': {
        summary: 'Agents and workflows as a team file',
        body: exportTeamSchema,
      },
      'POST /teams/preview': {
        summary: 'What importing a team file would create',
        body: previewTeamSchema,
      },
      'POST /teams/import': { summary: 'Import a team file', body: importTeamSchema },
      'GET /agents/{id}': { summary: 'An agent' },
      'PATCH /agents/{id}': { summary: 'Update an agent', body: patchSchema(agentFieldsSchema) },
      'DELETE /agents/{id}': { summary: 'Archive an agent' },
      'POST /agents/{id}/restore': { summary: 'Restore an archived agent' },
      'GET /agents/{id}/notes': {
        summary: 'Notes an agent has or suggests, in every project',
      },
      'POST /agents/{id}/notes': {
        summary: 'Add a note for one project',
        body: addAgentNoteSchema,
      },
      'PATCH /agents/{id}/notes/{noteId}': {
        summary: 'Change the text of a kept note',
        body: editAgentNoteSchema,
      },
      'DELETE /agents/{id}/notes/{noteId}': {
        summary: 'Delete a note, or discard a suggestion',
      },
      'POST /agents/{id}/notes/{noteId}/keep': {
        summary: 'Keep a suggested note, optionally with another text',
        body: keepAgentNoteSchema,
      },
      'GET /departments': { summary: 'List departments' },
      'POST /departments': { summary: 'Create a department', body: departmentSchema },
      'PATCH /departments/{id}': {
        summary: 'Update a department',
        body: patchSchema(departmentSchema),
      },
      'DELETE /departments/{id}': { summary: 'Delete a department' },
      'GET /connections': { summary: 'List connections (no secrets)' },
      'POST /connections': { summary: 'Add a connection', body: connectionSchema },
      'PATCH /connections/{id}': {
        summary: 'Update a connection',
        body: patchSchema(connectionFieldsSchema),
      },
      'DELETE /connections/{id}': { summary: 'Delete a connection' },
      'POST /connections/{id}/test': {
        summary: 'Test a connection on the runner',
        queued: true,
      },
      'GET /oauth/{provider}/setup': {
        summary: "The callback address to register in the provider's OAuth app",
      },
      'POST /oauth/{provider}/start': {
        summary: 'Start an OAuth sign-in; poll the returned id for the authorize URL (#9)',
        body: oauthStartRequestSchema,
        queued: true,
      },
      'GET /oauth/attempts/{id}': { summary: 'The progress of an OAuth sign-in' },
      'GET /oauth/callback/{provider}': {
        summary: "The provider's redirect after a sign-in; its single-use state is the credential",
        public: true,
      },
      'POST /github-app/setup': {
        summary: 'Start Create GitHub App: returns the manifest form to post to GitHub (#8c)',
        body: githubAppSetupRequestSchema,
      },
      'GET /github-app/setup': { summary: 'The Create GitHub App progress (no secrets)' },
      'GET /github-app/callback': {
        summary: "GitHub's redirect after creating the App; its single-use state is the credential",
        public: true,
      },
      'GET /model-catalog': {
        summary:
          'Models for a runtime and connection: the cached provider list, else the built-in one; loads a missing or day-old list in the background',
        query: modelCatalogQuerySchema,
      },
      'GET /models': {
        summary: 'My models: prices, where they come from and the agents that use each (#204)',
      },
      'GET /models/available': {
        summary: "Every model in the connected providers' cached lists; loads missing or old ones",
      },
      'POST /models': { summary: 'Add a model to My models', body: myModelInputSchema },
      'DELETE /models/{id}': {
        summary: 'Remove a model from My models; refused while an agent uses it',
      },
      'POST /models/sync': { summary: 'Check the prices of My models now', queued: true },
      'PUT /models/prices': {
        summary: 'Turn daily price updates on or off',
        body: modelPricePolicySchema,
      },
      'POST /models/{id}/price': {
        summary: 'Answer a held price, or use automatic prices again',
        body: modelPriceActionSchema,
      },
      'POST /model-catalog/refresh': {
        summary: 'Reload the provider model list on the runner',
        body: modelCatalogQuerySchema,
        queued: true,
      },
    },
  },
  {
    tag: 'Budgets',
    description: 'Spending budgets and the budget policy.',
    ops: {
      'GET /budgets': { summary: 'List budgets with spend' },
      'POST /budgets': { summary: 'Create a budget', body: budgetInputSchema },
      'PATCH /budgets/{id}': { summary: 'Update a budget', body: budgetUpdateSchema },
      'DELETE /budgets/{id}': { summary: 'Delete a budget' },
      'GET /budgets/policy': { summary: 'The budget policy' },
      'PUT /budgets/policy': { summary: 'Replace the budget policy', body: budgetPolicySchema },
      'GET /price-book': { summary: 'Model prices' },
      'POST /price-book': { summary: 'Add a model price', body: priceInputSchema },
    },
  },
  {
    tag: 'Skills and schedules',
    description: 'Skills, schedules and global settings.',
    ops: {
      'POST /skills': {
        summary: 'Create a skill from SKILL.md content',
        body: obj({ content: z.string().max(200000) }),
      },
      'PUT /skills/{id}': {
        summary: 'Save a new revision of a skill',
        body: obj({ content: z.string().max(200000), revision: z.number().int() }),
      },
      'PUT /skills/{id}/global': {
        summary: 'Load a skill in every run',
        body: obj({ global: z.boolean() }),
      },
      'GET /skills/{id}/revisions': { summary: "A skill's revisions" },
      'POST /skills/discover': { summary: 'Find skills on the runner host', queued: true },
      'POST /skills/import': {
        summary: 'Import a discovered skill',
        queued: true,
        body: obj({ path: z.string().max(3000) }),
      },
      'POST /schedules': { summary: 'Create a schedule', body: scheduleSchema },
      'PATCH /schedules/{id}': {
        summary: 'Enable or disable a schedule',
        body: obj({ enabled: z.boolean() }),
      },
      'DELETE /schedules/{id}': { summary: 'Delete a schedule' },
      'PUT /schedules/{id}/webhook': {
        summary: 'Give a schedule a webhook address, or change it; a new secret is shown once',
        body: scheduleWebhookInputSchema,
      },
      'POST /schedules/{id}/webhook/secret': {
        summary: 'Replace the secret; one made by Crewfloor is shown once',
        body: webhookSecretSchema,
      },
      'DELETE /schedules/{id}/webhook': { summary: 'Remove the webhook address' },
      'GET /schedules/{id}/deliveries': { summary: 'The last 20 messages and what came of them' },
      'PUT /settings/webhooks': {
        summary: 'The address the internet reaches this install at',
        body: webhookAddressSchema,
      },
      'POST /settings/retention': {
        summary: 'Event retention in days',
        body: obj({ days: z.number().int().min(7).max(3650) }),
      },
      'PUT /settings/concurrency': { summary: 'Concurrency limits', body: concurrencySchema },
      'PUT /settings/quiet-runs': {
        summary: 'Minutes without activity before a run is reported as quiet; null turns it off',
        body: quietRunsSchema,
      },
      'PUT /settings/permission-defaults': {
        summary: 'Default agent permissions',
        body: permissionDefaultsSchema,
      },
      'PUT /settings/command-rule-defaults': {
        summary: 'Default command rules',
        body: commandRulesSchema,
      },
      'PUT /settings/agents': { summary: 'Agent settings', body: agentSettingsSchema },
      'PUT /settings/batch-hold-labels': {
        summary: 'Labels that keep a task out of batches that name none',
        body: obj({ labels: holdLabelsSchema }),
      },
      'POST /settings/backup': { summary: 'Back up the database now', queued: true },
      'POST /settings/restore': { summary: 'Restore a backup', body: backupFileSchema },
    },
  },
  {
    tag: 'MCP servers and plugins',
    description: 'The MCP server registry and Claude Code host plugins.',
    ops: {
      'GET /mcp-servers': { summary: 'List MCP servers' },
      'POST /mcp-servers': { summary: 'Add an MCP server', body: mcpServerSchema },
      'POST /mcp-servers/apps': {
        summary: 'Add an app from the list, with values sealed to the runner key (#174)',
        body: mcpAppCreateSchema,
      },
      'PUT /mcp-servers/{id}/credential': {
        summary: "Replace an app's OAuth client or token, sealed to the runner key",
        body: mcpAppCredentialSchema,
      },
      'POST /mcp-servers/{id}/sign-in': {
        summary: "Start an app's OAuth sign-in; poll GET /oauth/attempts/{id} for its address",
        body: mcpSignInRequestSchema,
        queued: true,
      },
      'PATCH /mcp-servers/{id}': {
        summary: 'Update an MCP server',
        body: patchSchema(mcpServerFieldsSchema),
      },
      'DELETE /mcp-servers/{id}': { summary: 'Delete an MCP server' },
      'PUT /mcp-servers/{id}/access': {
        summary: 'Which agents and departments may use it',
        body: mcpAccessSchema,
      },
      'POST /mcp-servers/{id}/check': { summary: 'Check health on the runner', queued: true },
      'POST /mcp-servers/discover': {
        summary: 'Find MCP servers in host configs',
        queued: true,
      },
      'POST /mcp-servers/import': {
        summary: 'Import a discovered server',
        body: obj({ key: z.string() }),
      },
      'POST /host-plugins/discover': { summary: 'Rescan host plugins', queued: true },
      'POST /host-plugins/jobs': {
        summary: 'Search, look at, install, update or remove a plugin on the runner',
        body: pluginJobSchema,
        queued: true,
      },
      'GET /host-plugins/jobs/{id}': { summary: 'The state and outcome of a plugin step' },
      'PATCH /host-plugins/{id}': { summary: 'Plugin settings', body: pluginSettingsSchema },
      'PUT /host-plugins/{id}/access': {
        summary: 'Which agents and departments load it',
        body: pluginAccessSchema,
      },
    },
  },
  {
    tag: 'Trackers',
    description: 'Task sources (GitHub, Jira, …), imports and sync.',
    ops: {
      'GET /task-sources': { summary: 'List task sources' },
      'POST /task-sources': { summary: 'Add a task source', body: taskSourceInputSchema },
      'PATCH /task-sources/{id}': { summary: 'Update a task source', body: taskSourcePatchSchema },
      'DELETE /task-sources/{id}': { summary: 'Delete a task source' },
      'POST /task-sources/{id}/archive': { summary: 'Archive a task source' },
      'POST /task-sources/{id}/unarchive': { summary: 'Restore an archived task source' },
      'POST /task-sources/{id}/sync-now': { summary: 'Sync now', queued: true },
      'POST /task-sources/{id}/retry-pushes': { summary: 'Retry failed tracker updates' },
      'POST /task-sources/{id}/import': {
        summary: 'Import chosen tracker items',
        body: taskSourceImportSchema,
      },
      'POST /task-sources/{id}/search': {
        summary: 'Search the tracker (waits for the runner)',
        body: trackerSearchSchema,
      },
      'POST /task-sources/discover': {
        summary: 'List projects a tracker credential can see',
        body: trackerDiscoverSchema,
      },
      'POST /task-sources/preview': {
        summary: 'Preview what a source would import',
        body: taskSourceInputSchema,
      },
      'POST /task-imports': {
        summary: 'Import tasks from tracker links',
        body: taskLinkImportSchema,
      },
      'POST /hooks/{sourceId}': {
        summary: 'Tracker webhook (signed raw body; not for API clients)',
        public: true,
      },
      'POST /hooks/schedules/{id}': {
        summary: "Start a schedule from outside, with the schedule's own secret or signature",
        public: true,
      },
    },
  },
  {
    tag: 'Runners and observation',
    description: 'Runner hosts, the doctor, and observed local sessions.',
    ops: {
      'GET /runners': { summary: 'List runners' },
      'POST /runners': {
        summary: 'Register a runner; shows its token once',
        body: runnerCreateSchema,
      },
      'PATCH /runners/{id}': {
        summary:
          'Rename a runner, or switch your own Claude Code and Codex sign-ins there on or off',
        body: runnerUpdateSchema,
      },
      'POST /runners/{id}/setup-code': {
        summary: "Make a runner's setup code; works once, for 15 minutes",
      },
      'POST /runners/{id}/default': { summary: 'Make a runner the default' },
      'POST /runners/{id}/revoke': { summary: "Revoke a runner's token" },
      'DELETE /runners/{id}': { summary: 'Delete a runner that has no projects' },
      'GET /doctor': { summary: 'Doctor findings' },
      'POST /doctor/fix': { summary: 'Apply a suggested fix', body: doctorFindingRefSchema },
      'POST /doctor/undo': {
        summary: 'Undo a fix',
        body: obj({ activityId: z.guid() }).strict(),
      },
      'POST /doctor/dismiss': { summary: 'Dismiss a finding', body: doctorFindingRefSchema },
      'POST /observation/local': {
        summary: 'Turn local session observation on or off',
        queued: true,
        body: obj({ provider: z.enum(['claude', 'codex', 'cursor']), enabled: z.boolean() }),
      },
      'POST /observation/local/capture': {
        summary: 'Content capture level for local sessions',
        body: localCaptureSchema,
      },
      'DELETE /observation/local/{provider}/content': {
        summary: 'Delete captured content for a provider',
      },
      'GET /sessions/{id}/events': {
        summary: "An observed session's events",
        query: sessionEventsPageSchema,
      },
      'POST /sessions/{id}/transcript': {
        summary: "Load an observed session's whole transcript from the host",
        queued: true,
      },
      'DELETE /sessions/{id}': { summary: 'Remove an observed session' },
      'POST /sessions/remove-stale': {
        summary: 'Remove sessions idle for `hours`',
        body: obj({ hours: z.number().int().min(1).max(8760).default(24) }),
      },
    },
  },
];

/** `METHOD /path` with Express `:param` style, as `tests/openapi.test.ts` scans the source. */
export const documentedRoutes = sections.flatMap(({ ops }) =>
  Object.keys(ops).map((key) => key.replace(/\{(\w+)\}/g, ':$1')),
);

function jsonSchema(schema: z.ZodType) {
  const { $schema: _dialect, ...json } = z.toJSONSchema(schema, {
    io: 'input',
    unrepresentable: 'any',
    target: 'draft-2020-12',
  });
  return json;
}

function queryParameters(schema: z.ZodType) {
  const json = jsonSchema(schema) as {
    properties?: Record<string, object>;
    required?: string[];
  };
  return Object.entries(json.properties ?? {}).map(([name, s]) => ({
    name,
    in: 'query',
    required: json.required?.includes(name) ?? false,
    schema: s,
  }));
}

const errorResponse = { $ref: '#/components/responses/Error' };

/** The OpenAPI 3.1 document served at `GET /api/v1/openapi.json` and written to docs/openapi.json. */
export function buildOpenApi() {
  const paths: Record<string, Record<string, object>> = {};
  for (const { tag, ops } of sections) {
    for (const [key, op] of Object.entries(ops)) {
      const [method, path] = key.split(' ');
      const express = path.replace(/\{(\w+)\}/g, ':$1');
      const params = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
        name,
        in: 'path',
        required: true,
        schema: { type: 'string' },
      }));
      if (op.idempotent)
        params.push({
          name: 'Idempotency-Key',
          in: 'header',
          required: true,
          schema: { type: 'string', format: 'uuid' } as never,
        });
      const ok = op.queued ? '202' : method === 'POST' && op.body ? '201' : '200';
      const scope = op.public ? undefined : tokenScopeFor(method, express);
      paths[path] ??= {};
      paths[path][method.toLowerCase()] = {
        tags: [tag],
        summary: op.summary,
        operationId: `${method.toLowerCase()}${express.replace(/[^a-zA-Z0-9]+(\w)?/g, (_m, c?: string) => (c ?? '').toUpperCase())}`,
        ...(op.public
          ? { security: [] }
          : {
              'x-required-role': requiredRole(method, express),
              'x-token-scope': scope,
              ...(scope === 'never' && { security: [{ session: [] }] }),
            }),
        ...((params.length || op.query) && {
          parameters: [...params, ...(op.query ? queryParameters(op.query) : [])],
        }),
        ...(op.body && {
          requestBody: {
            required: true,
            content: { 'application/json': { schema: jsonSchema(op.body) } },
          },
        }),
        responses: {
          [ok]: op.stream
            ? { description: 'Event stream', content: { 'text/event-stream': {} } }
            : op.file
              ? { description: 'The file', content: { 'application/octet-stream': {} } }
              : { description: 'OK', content: { 'application/json': {} } },
          ...(!op.public && {
            '401': errorResponse,
            '403': errorResponse,
          }),
          '400': errorResponse,
        },
      };
    }
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Crewfloor REST API',
      version: '1',
      description:
        'The REST API behind the Crewfloor web app. See docs/API.md for authentication, conventions and examples. `x-required-role` is the lowest workspace role that may call an operation; `x-token-scope` is the API token scope it needs (`never`: browser session only).',
      license: { name: 'Apache-2.0', identifier: 'Apache-2.0' },
    },
    servers: [{ url: '/api/v1' }],
    tags: sections.map(({ tag, description }) => ({ name: tag, description })),
    security: [{ bearer: [] }, { session: [] }],
    paths,
    components: {
      securitySchemes: {
        bearer: {
          type: 'http',
          scheme: 'bearer',
          description: 'Personal API token `cf_pat_…` from Settings → API tokens.',
        },
        session: {
          type: 'apiKey',
          in: 'cookie',
          name: 'cf_session',
          description:
            'Browser session from POST /auth/login. Writes also need an `Origin` header of the app.',
        },
      },
      responses: {
        Error: {
          description: 'Error',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['error'],
                properties: {
                  error: { type: 'string' },
                  issues: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        path: { type: 'array', items: { type: ['string', 'number'] } },
                        message: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}
