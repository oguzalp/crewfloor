import { listProviderLimits } from './provider-limits.js';
import express from 'express';
import { z } from 'zod';
import { desc, eq, gt, and, isNull, isNotNull } from 'drizzle-orm';
import { config, assertSecrets, secretKeyWarning } from './config.js';
import { db, sql, closeDatabase } from './db.js';
import * as s from './schema.js';
import { migrate } from './migrate.js';
import {
  cancelRun,
  enqueueRun,
  ingest,
  resolveApproval,
  decidedApprovals,
  saveSkill,
  tailStartCursor,
} from './service.js';
import { listAgents, NotFoundError } from './agents.js';
import { agentRoutes } from './agent-routes.js';
import { agentNoteRoutes } from './agent-note-routes.js';
import { listNoteSuggestions } from './agent-notes.js';
import { connectionTestRoutes } from './connection-test.js';
import { oauthCallbackRoutes, oauthRoutes } from './oauth.js';
import {
  GITHUB_APP_SETUP_KEY,
  githubAppCallbackRoutes,
  githubAppSetupRoutes,
} from './github-app-setup.js';
import { modelCatalogRoutes } from './model-catalog.js';
import { myModelRoutes } from './my-models-routes.js';
import { budgetRoutes } from './budget-routes.js';
import { agentMetrics } from './metrics.js';
import { killSwitchRoutes } from './kill-switch.js';
import { listMcpServers, mcpRoutes } from './mcp-routes.js';
import { mcpAppRoutes } from './mcp-apps.js';
import { mcpHostRefs, mcpHostRoutes } from './mcp-host-routes.js';
import { listHostPlugins, pluginRoutes } from './plugin-routes.js';
import { pluginJobRoutes } from './plugin-jobs.js';
import { maintenanceRoutes } from './maintenance-routes.js';
import { ceoRoutes, ensureCeo } from './ceo.js';
import { waitingPlans } from './ceo-plans.js';
import { ceoStartRoutes } from './ceo-start.js';
import { queuedMessageRoutes, runMessages } from './queued-messages.js';
import { runArchiveRoutes } from './run-archive.js';
import { runEvents, runEventsRoutes } from './run-events.js';
import { retryRun } from './run-retry.js';
import { assertProjectActive, projectArchiveRoutes } from './project-archive.js';
import { taskArchiveRoutes } from './task-archive.js';
import { listOpenDependencies } from './task-dependencies.js';
import { conversationRoutes } from './conversation-routes.js';
import { continueRun } from './continue-run.js';
import { newestOfSession, sendReview } from './run-review.js';
import { deliverableRoutes, runDeliverables } from './deliverables.js';
import { listRunImages, runImageRoutes } from './run-images.js';
import { taskRoutes } from './task-sources.js';
import { trackerArchiveRoutes } from './task-source-archive.js';
import { trackerQueryRoutes } from './tracker-queries.js';
import { goalRoutes, listGoals } from './goals.js';
import { workflowRoutes } from './workflow-routes.js';
import { teamRoutes } from './teams.js';
import { applyRevertReport } from './workflow-merge.js';
import { batchRoutes } from './batch-routes.js';
import { platformRoutes } from './platform-routes.js';
import { runTests } from './platform.js';
import { apiTokenRoutes } from './api-token-routes.js';
import { extensionRoutes } from './extensions.js';
import { doctorRoutes } from './doctor-routes.js';
import { externalSessionRoutes } from './external-session-routes.js';
import { assertRebindable, runnerRoutes } from './runner-routes.js';
import { runnerVersion } from './runner-bundle.js';
import { publicRunnerRoutes, runnerBundleRoutes } from './runner-setup.js';
import { assertLiveRunner, commandForRunner } from './runners.js';
import { mcpRoute } from './mcp/route.js';
import { buildOpenApi } from './openapi.js';
import { createTask } from './tasks.js';
import { cloneProjectRoutes } from './clone-project.js';
import { newProjectRoutes } from './new-project.js';
import { errorHandler } from './errors.js';
import { assertCodeHostConnection } from './code-host.js';
import { hookRoute } from './webhooks.js';
import { scheduleHookRoute } from './schedule-webhooks.js';
import { listSchedules, scheduleRoutes } from './schedule-routes.js';
import { authRoutes, currentSessionId, publicAuthRoutes, requireAuth } from './auth-routes.js';
import { eventStreams } from './request-limits.js';
import { auditRoutes, auditWrites } from './roles.js';
import { notificationRoutes } from './notification-routes.js';
import { memberRoutes, publicInviteRoutes } from './member-routes.js';
import { usageSeries } from './usage-series.js';
import { addPrice, listPrices, runUsageSummary, seedPriceBook, usageReport } from './usage.js';
import {
  projectSchema,
  projectMergeSchema,
  redact,
  usageQuerySchema,
  usageSeriesQuerySchema,
  agentMetricsQuerySchema,
  permissionDefaultsSchema,
  commandRulesSchema,
  agentSettingsSchema,
  concurrencySchema,
  quietRunsSchema,
  backupEntrySchema,
  maintenanceSchema,
  sealKeySchema,
  captureLevelSchema,
  questionAnswersSchema,
  BATCH_HOLD_LABELS_KEY,
  holdLabelsSchema,
} from '@crewfloor/shared';
assertSecrets();
const keyWarning = secretKeyWarning();
if (keyWarning) console.warn(keyWarning);
await migrate();
await seedPriceBook();
// The CEO exists from the first start, so the Office and Agents show it before any CEO message (#282).
await ensureCeo();
const app = express();
app.disable('x-powered-by');
// A forwarded client IP counts only from a loopback or private-network proxy (Next, Caddy, Traefik),
// read from the right, so rate limits and sessions see the client, not the proxy (#69).
app.set('trust proxy', 'loopback, uniquelocal');
// Tracker webhooks (#68): public, signed over the raw body, so before express.json and the
// browser Origin check (a tracker sends no Origin).
app.post('/api/v1/hooks/:sourceId', express.raw({ type: '*/*', limit: '1mb' }), hookRoute);
// #192: the same for a schedule's own address.
app.post(
  '/api/v1/hooks/schedules/:id',
  express.raw({ type: '*/*', limit: '1mb' }),
  scheduleHookRoute,
);
app.use(express.json({ limit: '2mb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  if (req.headers.origin && ![config.origin, 'http://localhost:4311'].includes(req.headers.origin))
    return res.status(403).json({ error: 'Origin not allowed' });
  next();
});
// External MCP (#177): its own bearer check, before and apart from the cookie middleware.
app.all('/mcp', mcpRoute);
app.get('/api/v1/health', async (_req, res) => {
  await sql`SELECT 1`;
  res.json({ ok: true, protocolVersion: 1 });
});
// The REST API reference (#82): public, it describes routes and holds no data.
let openApiDocument: ReturnType<typeof buildOpenApi> | undefined;
app.get('/api/v1/openapi.json', (_req, res) => {
  res.json((openApiDocument ??= buildOpenApi()));
});
app.use('/api/v1', publicAuthRoutes);
// Invite tokens sit in the path, so these stay before requireAuth and auditWrites.
app.use('/api/v1', publicInviteRoutes);
// Platform tools (#266): the run token is their only credential, so agents never hold a runner's.
app.use('/api/v1', platformRoutes);
// #8c: GitHub's redirect carries no session cookie (SameSite=strict); its single-use state is the credential.
app.use('/api/v1', githubAppCallbackRoutes);
// #9: the same for an OAuth provider's redirect.
app.use('/api/v1', oauthCallbackRoutes);
// #269: a machine that is being set up as a runner has only its single-use code.
app.use('/api/v1', publicRunnerRoutes);
app.use('/api/v1', requireAuth);
app.use('/api/v1', runnerBundleRoutes);
app.use('/api/v1', auditWrites);
app.use('/api/v1', authRoutes);
app.use('/api/v1', auditRoutes);
app.use('/api/v1', memberRoutes);
app.get('/api/v1/state', async (_req, res) => {
  const [
    projects,
    tasks,
    runs,
    sessions,
    skills,
    schedules,
    approvals,
    settings,
    agents,
    departments,
    connections,
    mcpServers,
    agentTemplates,
    goals,
    hostPlugins,
    providerLimits,
    noteSuggestions,
    openDependencies,
    ceoPlans,
  ] = await Promise.all([
    db.select().from(s.projects),
    db.select().from(s.tasks).where(isNull(s.tasks.archivedAt)).orderBy(desc(s.tasks.createdAt)),
    db
      .select()
      .from(s.runs)
      .where(isNull(s.runs.archivedAt))
      .orderBy(desc(s.runs.createdAt))
      .limit(200),
    db
      .select()
      .from(s.sessions)
      .where(isNull(s.sessions.hiddenAt))
      .orderBy(desc(s.sessions.lastSeen))
      .limit(300),
    db.select().from(s.skills),
    listSchedules(),
    db.select().from(s.approvals).where(isNull(s.approvals.decision)),
    db.select().from(s.settings),
    listAgents(),
    db.select().from(s.departments).orderBy(s.departments.sort),
    db.select(s.connectionView).from(s.connections).orderBy(s.connections.name),
    listMcpServers(),
    db.select().from(s.agentTemplates).orderBy(s.agentTemplates.name),
    listGoals(),
    listHostPlugins(),
    listProviderLimits(),
    listNoteSuggestions(),
    listOpenDependencies(),
    waitingPlans(),
  ]);
  res.json({
    // Pickers read `projects`; archived ones are only for names and the Settings list.
    projects: projects.filter((p) => !p.archivedAt),
    archivedProjects: projects.filter((p) => p.archivedAt),
    // #226: what each task still waits for, so a card can name it.
    tasks: tasks.map((t) => ({ ...t, waitsFor: openDependencies.get(t.id) ?? [] })),
    runs,
    sessions,
    skills,
    schedules,
    approvals,
    settings: Object.fromEntries(
      settings.filter((x) => x.key !== GITHUB_APP_SETUP_KEY).map((x) => [x.key, x.value]),
    ),
    agents,
    departments,
    connections,
    mcpServers,
    agentTemplates,
    goals,
    hostPlugins,
    // #100: plan usage per sign-in, as the providers last reported it.
    providerLimits,
    // #191: notes agents suggest, waiting for a person.
    noteSuggestions,
    // CEO plans that wait for a person.
    ceoPlans,
  });
});
app.use('/api/v1', scheduleRoutes);
app.use('/api/v1', agentRoutes);
app.use('/api/v1', agentNoteRoutes);
app.use('/api/v1', connectionTestRoutes);
app.use('/api/v1', githubAppSetupRoutes);
app.use('/api/v1', oauthRoutes);
app.use('/api/v1', modelCatalogRoutes);
app.use('/api/v1', myModelRoutes);
app.use('/api/v1', budgetRoutes);
app.use('/api/v1', killSwitchRoutes);
app.use('/api/v1', mcpRoutes);
app.use('/api/v1', mcpAppRoutes);
app.use('/api/v1', mcpHostRoutes);
app.use('/api/v1', pluginRoutes);
app.use('/api/v1', pluginJobRoutes);
app.use('/api/v1', maintenanceRoutes);
app.use('/api/v1', taskArchiveRoutes);
app.use('/api/v1', taskRoutes);
app.use('/api/v1', deliverableRoutes);
app.use('/api/v1', runImageRoutes);
app.use('/api/v1', trackerArchiveRoutes);
app.use('/api/v1', trackerQueryRoutes);
app.use('/api/v1', goalRoutes);
app.use('/api/v1', workflowRoutes);
app.use('/api/v1', teamRoutes);
app.use('/api/v1', queuedMessageRoutes);
app.use('/api/v1', runArchiveRoutes);
app.use('/api/v1', runEventsRoutes);
app.use('/api/v1', batchRoutes);
app.use('/api/v1', ceoRoutes);
app.use('/api/v1', ceoStartRoutes);
app.use('/api/v1', conversationRoutes);
app.use('/api/v1', apiTokenRoutes);
app.use('/api/v1', notificationRoutes);
app.use('/api/v1', doctorRoutes);
app.use('/api/v1', externalSessionRoutes);
app.use('/api/v1', runnerRoutes);
app.use('/api/v1', projectArchiveRoutes);
app.use('/api/v1', newProjectRoutes);
app.use('/api/v1', cloneProjectRoutes);
// #17: after requireAuth and auditWrites, so an extension's routes get the same checks.
app.use('/api/v1', extensionRoutes());
app.post('/api/v1/projects', async (req, res) => {
  const input = projectSchema.parse(req.body);
  if (input.runnerId) await assertLiveRunner(input.runnerId);
  const [row] = await db
    .insert(s.projects)
    .values({ ...input, createdBy: req.user?.id })
    .returning();
  res.status(201).json(row);
});
app.patch('/api/v1/projects/:id', async (req, res) => {
  const input = projectMergeSchema.parse(req.body);
  if (input.runnerId) await assertRebindable(z.guid().parse(req.params.id), input.runnerId);
  if (input.codeHostConnectionId) await assertCodeHostConnection(input.codeHostConnectionId);
  const [row] = await db
    .update(s.projects)
    .set(input)
    .where(eq(s.projects.id, z.guid().parse(req.params.id)))
    .returning();
  if (!row) throw new NotFoundError('Project not found');
  res.json(row);
});
app.post('/api/v1/tasks', async (req, res) => {
  res.status(201).json(await createTask(db, req.body));
});
app.post('/api/v1/runs', async (req, res) => {
  const key = z.guid().parse(req.headers['idempotency-key']);
  res.status(201).json(await enqueueRun(req.body, key, {}, req.user?.id));
});
app.get('/api/v1/runs/:id', async (req, res) => {
  const id = z.guid().parse(req.params.id);
  const [run] = await db.select().from(s.runs).where(eq(s.runs.id, id));
  if (!run) return res.status(404).json({ error: 'Run not found' });
  res.json({
    run,
    ...(await runEvents(id)),
    ...(await runMessages(id)),
    usage: await runUsageSummary(id),
    approvals: await decidedApprovals(id),
    tests: await runTests(id),
    deliverables: await runDeliverables(id),
    images: await listRunImages(id),
    // #177: null = this one; a later run of the session changed the files since.
    newerRunId: await newestOfSession(run.sessionId).then((n) => (n === id ? null : n)),
  });
});
app.get('/api/v1/metrics/agents', async (req, res) => {
  res.json(await agentMetrics(agentMetricsQuerySchema.parse(req.query)));
});
app.get('/api/v1/usage/series', async (req, res) => {
  res.json(await usageSeries(usageSeriesQuerySchema.parse(req.query)));
});
app.get('/api/v1/usage', async (req, res) => {
  res.json(await usageReport(usageQuerySchema.parse(req.query)));
});
app.post('/api/v1/runs/:id/cancel', async (req, res) => {
  await cancelRun(z.guid().parse(req.params.id));
  res.json({ ok: true });
});
app.post('/api/v1/runs/:id/continue', async (req, res) => {
  const typed = z.string().trim().min(1).max(60000).parse(req.body.prompt);
  const key = z.guid().parse(req.headers['idempotency-key']);
  const next = await continueRun(z.guid().parse(req.params.id), typed, key, req.user?.id);
  res.status(201).json(next);
});
// #177: notes on the run's diff, sent to its agent in one go.
app.post('/api/v1/runs/:id/review', async (req, res) => {
  const key = z.guid().parse(req.headers['idempotency-key']);
  res.json(await sendReview(z.guid().parse(req.params.id), req.body, key, req.user?.id));
});
app.post('/api/v1/runs/:id/retry', async (req, res) => {
  const key = z.guid().parse(req.headers['idempotency-key']);
  res.status(201).json(await retryRun(z.guid().parse(req.params.id), key, req.user?.id));
});
app.post('/api/v1/approvals/:id', async (req, res) => {
  const id = z.guid().parse(req.params.id);
  const body = z
    .object({
      decision: z.enum(['allow', 'deny']),
      always: z.literal(true).optional(),
      // #26: add `<first word>:*` to the agent's allowed commands instead of a whole category.
      alwaysCommand: z.literal(true).optional(),
      // #178: with `deny` on a merge card: send the pull request back to be fixed.
      sendBack: z.literal(true).optional(),
      answers: questionAnswersSchema.optional(),
    })
    .parse(req.body);
  await resolveApproval(
    id,
    body.decision,
    body.always,
    body.alwaysCommand,
    body.answers,
    req.user?.id,
    body.sendBack,
  );
  res.json({ ok: true });
});
app.post('/api/v1/skills', async (req, res) => {
  res.status(201).json(await saveSkill(z.string().max(200000).parse(req.body.content)));
});
app.put('/api/v1/skills/:id', async (req, res) => {
  res.json(
    await saveSkill(
      z.string().max(200000).parse(req.body.content),
      z.guid().parse(req.params.id),
      z.number().int().parse(req.body.revision),
    ),
  );
});
app.put('/api/v1/skills/:id/global', async (req, res) => {
  const global = z.object({ global: z.boolean() }).parse(req.body).global;
  const [row] = await db
    .update(s.skills)
    .set({ global })
    .where(eq(s.skills.id, z.guid().parse(req.params.id)))
    .returning({ id: s.skills.id });
  if (!row) throw new NotFoundError('Skill not found');
  res.json({ ok: true });
});
app.get('/api/v1/skills/:id/revisions', async (req, res) => {
  res.json(
    await db
      .select()
      .from(s.skillRevisions)
      .where(eq(s.skillRevisions.skillId, z.guid().parse(req.params.id)))
      .orderBy(desc(s.skillRevisions.revision)),
  );
});
app.post('/api/v1/skills/discover', async (_req, res) => {
  await db.insert(s.commands).values({ type: 'discover-skills', payload: {} });
  res.status(202).json({ ok: true });
});
app.post('/api/v1/skills/import', async (req, res) => {
  const source = z.string().max(3000).parse(req.body.path);
  const [catalog] = await db.select().from(s.settings).where(eq(s.settings.key, 'skillCatalog'));
  if (!(catalog?.value as any[])?.some((x) => x.path === source))
    throw new Error('Discover the skill before importing');
  await db.insert(s.commands).values({ type: 'import-skill', payload: { path: source } });
  res.status(202).json({ ok: true });
});
app.post('/api/v1/settings/retention', async (req, res) => {
  const days = z.number().int().min(7).max(3650).parse(req.body.days);
  await db
    .insert(s.settings)
    .values({ key: 'retention', value: { days } })
    .onConflictDoUpdate({ target: s.settings.key, set: { value: { days } } });
  res.json({ ok: true });
});
app.put('/api/v1/settings/concurrency', async (req, res) => {
  const value = concurrencySchema.parse(req.body);
  await db
    .insert(s.settings)
    .values({ key: 'concurrency', value })
    .onConflictDoUpdate({ target: s.settings.key, set: { value } });
  res.json({ ok: true });
});
app.put('/api/v1/settings/quiet-runs', async (req, res) => {
  const value = quietRunsSchema.parse(req.body);
  await db
    .insert(s.settings)
    .values({ key: 'quietRuns', value })
    .onConflictDoUpdate({ target: s.settings.key, set: { value } });
  res.json({ ok: true });
});
app.put('/api/v1/settings/permission-defaults', async (req, res) => {
  const value = permissionDefaultsSchema.parse(req.body);
  await db
    .insert(s.settings)
    .values({ key: 'permissionDefaults', value })
    .onConflictDoUpdate({ target: s.settings.key, set: { value } });
  res.json({ ok: true });
});
// #26: the command rules a newly hired Claude agent starts with.
app.put('/api/v1/settings/command-rule-defaults', async (req, res) => {
  const value = commandRulesSchema.parse(req.body);
  await db
    .insert(s.settings)
    .values({ key: 'commandRuleDefaults', value })
    .onConflictDoUpdate({ target: s.settings.key, set: { value } });
  res.json({ ok: true });
});
// #106: labels that keep a task out of batches that do not name their own.
app.put('/api/v1/settings/batch-hold-labels', async (req, res) => {
  const value = holdLabelsSchema.parse(req.body.labels);
  await db
    .insert(s.settings)
    .values({ key: BATCH_HOLD_LABELS_KEY, value })
    .onConflictDoUpdate({ target: s.settings.key, set: { value } });
  res.json({ ok: true });
});
app.put('/api/v1/settings/agents', async (req, res) => {
  const value = agentSettingsSchema.parse(req.body);
  await db
    .insert(s.settings)
    .values({ key: 'agents', value })
    .onConflictDoUpdate({ target: s.settings.key, set: { value } });
  res.json({ ok: true });
});
app.get('/api/v1/price-book', async (_req, res) => {
  res.json(await listPrices());
});
app.post('/api/v1/price-book', async (req, res) => {
  res.status(201).json(await addPrice(req.body));
});
app.post('/api/v1/projects/:id/observe', async (req, res) => {
  const [project] = await db
    .select()
    .from(s.projects)
    .where(eq(s.projects.id, z.guid().parse(req.params.id)));
  if (!project) throw new Error('Project not found');
  assertProjectActive(project);
  await db.insert(s.commands).values({
    type: 'observe',
    payload: { path: project.path, installHooks: !!req.body.installHooks },
    runnerId: project.runnerId,
  });
  res.status(202).json({ ok: true });
});
app.post('/api/v1/observation/local', async (req, res) => {
  const payload = z
    .object({ provider: z.enum(['claude', 'codex', 'cursor']), enabled: z.boolean() })
    .parse(req.body);
  await db.insert(s.commands).values({ type: 'observe-local', payload });
  res.status(202).json({ ok: true });
});
app.get('/api/v1/events', async (req, res) => {
  const explicit = req.headers['last-event-id'] || req.query.after;
  let cursor = Math.max(0, Number(explicit || 0) || 0);
  if (!explicit && req.query.tail) {
    const tail = z.coerce.number().int().min(1).max(500).parse(req.query.tail);
    cursor = await tailStartCursor(tail);
  }
  let closed = false;
  // Capped per session and in total (#54); a new tab past the cap closes the session's oldest.
  const release = eventStreams.admit(
    req.apiToken ? `token:${req.apiToken.id}` : currentSessionId(req),
    () => {
      closed = true;
      res.end();
    },
  );
  if (!release)
    return res.set('Retry-After', '30').status(503).json({ error: 'Too many live streams' });
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  req.on('close', () => {
    closed = true;
    release();
  });
  while (!closed) {
    try {
      const rows = await db
        .select()
        .from(s.events)
        .where(gt(s.events.cursor, cursor))
        .orderBy(s.events.cursor)
        .limit(200);
      if (closed) break;
      for (const event of rows) {
        res.write(`id: ${event.cursor}\ndata: ${JSON.stringify(event)}\n\n`);
        cursor = event.cursor;
      }
      if (!rows.length) res.write(': heartbeat\n\n');
    } catch {
      if (!closed) res.write('event: unavailable\ndata: {}\n\n');
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  res.end();
});
// Connection and MCP refs: the next heartbeat reports which are set on the host, never values.
async function hostRefs() {
  const connections = await db
    .selectDistinct({ ref: s.connections.credentialRef })
    .from(s.connections)
    .where(isNotNull(s.connections.credentialRef));
  return [...new Set([...connections.map((x) => x.ref!), ...(await mcpHostRefs())])];
}
app.post('/api/v1/runner/heartbeat', async (req, res) => {
  const body = z
    .object({
      protocolVersion: z.literal(1),
      providers: z.record(z.string(), z.unknown()),
      activeRunIds: z.array(z.guid()),
      localObservation: z.record(z.string(), z.boolean()).optional(),
      localCapture: z.record(z.string(), captureLevelSchema).optional(),
      connections: z.record(z.string(), z.boolean()).optional(),
      sealKey: sealKeySchema.optional(),
      oauthProviders: z.array(z.string().max(40)).max(20).optional(),
      projectRoots: z.array(z.string().max(1000)).max(50).optional(),
      errors: z.array(z.string()).optional(),
      backups: z.array(backupEntrySchema).max(50).optional(),
      maintenance: maintenanceSchema.optional(),
    })
    .parse(req.body);
  const runner = req.runner!;
  const value = redact({ ...body, lastSeen: new Date().toISOString() });
  await db
    .update(s.runners)
    .set({ lastSeenAt: new Date(), health: value })
    .where(eq(s.runners.id, runner.id));
  // shortcut: the default runner is mirrored to settings.runner, which 14 host-level readers use; give them runners.health when they get a per-runner view.
  if (runner.isDefault)
    await db
      .insert(s.settings)
      .values({ key: 'runner', value })
      .onConflictDoUpdate({ target: s.settings.key, set: { value } });
  res.json({
    ok: true,
    credentialRefs: await hostRefs(),
    isDefault: runner.isDefault,
    // #269: a runner that install.sh set up updates itself to it. Never a reason to fail a heartbeat.
    runnerVersion: await runnerVersion().catch(() => null),
  });
});
app.get('/api/v1/runner/commands', async (req, res) => {
  res.json(
    await db
      .select()
      .from(s.commands)
      .where(and(eq(s.commands.status, 'pending'), commandForRunner(req.runner!.id)))
      .orderBy(s.commands.createdAt)
      .limit(100),
  );
});
app.post('/api/v1/runner/commands/:id/ack', async (req, res) => {
  await db
    .update(s.commands)
    .set({ status: 'accepted' })
    .where(
      and(
        eq(s.commands.id, z.guid().parse(req.params.id)),
        eq(s.commands.status, 'pending'),
        commandForRunner(req.runner!.id),
      ),
    );
  res.json({ ok: true });
});
app.post('/api/v1/runner/events', async (req, res) => {
  for (const event of z.array(z.unknown()).max(100).parse(req.body))
    await ingest(event, req.runner!.id);
  res.json({ ok: true });
});
app.post('/api/v1/runner/reverts', async (req, res) => {
  await applyRevertReport(req.body);
  res.json({ ok: true });
});
app.post('/api/v1/runner/catalog', async (req, res) => {
  const value = z
    .array(z.object({ path: z.string(), slug: z.string(), description: z.string() }))
    .max(2000)
    .parse(req.body);
  await db
    .insert(s.settings)
    .values({ key: 'skillCatalog', value })
    .onConflictDoUpdate({ target: s.settings.key, set: { value } });
  res.json({ ok: true, credentialRefs: await hostRefs() });
});
app.post('/api/v1/runner/import', async (req, res) => {
  try {
    res.json(
      await saveSkill(
        z.string().max(200000).parse(req.body.content),
        undefined,
        undefined,
        z.string().parse(req.body.source),
      ),
    );
  } catch (e) {
    if ((e as any).cause?.code === '23505' || (e as any).code === '23505')
      return res.json({ skipped: true, reason: 'A copy with this name already exists' });
    throw e;
  }
});
app.use(errorHandler);
const server = app.listen(config.port, process.env.API_BIND || '127.0.0.1', () =>
  console.log(`API ready on port ${config.port}`),
);
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () =>
    server.close(async () => {
      await closeDatabase();
      process.exit(0);
    }),
  );
