import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertSecureApiUrl, connectionStatus, root, runnerConfig } from './config.js';
import { runnerKey } from './runner-key.js';
import { startRunCodeHost } from './run-code-host.js';
import { browserReport, openBrowser } from './browser.js';
import { checkMcpApp, openMcpApps } from './mcp-relay.js';
import { startRunGithub, type RunGithub } from './run-github.js';
import { liveDiff } from './live-diff.js';
import { ApiError, flushOutbox } from './outbox.js';
import { backup, listBackups, recordMaintenance, restore } from './maintenance.js';
import { withPermissions } from './permissions.js';
import { denialBudget } from './denial-budget.js';
import { syncTaskSource } from './task-sources.js';
import { runTrackerQuery } from './tracker-query.js';
import {
  codeHostToken,
  COMMENT_PERMISSIONS,
  LOGS_PERMISSIONS,
  MERGE_PERMISSIONS,
  REVERT_PERMISSIONS,
} from './code-host/token.js';
import {
  collectSentBack,
  findRevert,
  mergePullRequest,
  postComment,
} from './code-host/merge-gate.js';
import { NeedsWorkError } from './code-host/pull-work.js';
import { openPullRequest } from './open-pull.js';
import { prepareWorkspace, exec, githubRepo, validateProject } from './workspace.js';
import { ensureAgentProgram } from './agent-program.js';
import { withInstallPrompt } from './install-prompt.js';
import { setupPending, setUpProject } from './project-setup.js';
import { cloneProject } from './clone-project.js';
import { freshBase } from './fresh-base.js';
import { createProjectFolder } from './new-project.js';
import { acpAdapter } from './acp.js';
import { codexAdapter, discoverCodex, CODEX_TESTED_VERSION } from './codex.js';
import { claudeAdapter, CLAUDE_TESTED_VERSION } from './claude.js';
import { BudgetStop, providerLimitFrom } from './claude-events.js';
import { claudeSdkAdapter, CLAUDE_SDK_TESTED_VERSION, usesClaudeSdk } from './claude-sdk.js';
import { openrouterAdapter } from './openrouter.js';
import { discoverSkills, readDiscoveredSkill, installHooks } from './observe.js';
import { discoverMcp } from './mcp.js';
import { installedPlugins, pluginReport } from './plugins.js';
import { pluginUpdates, runPluginJob } from './plugin-jobs.js';
import { projectFilesReport } from './project-files.js';
import { runImageUploader } from './platform-client.js';
import { imageCollector } from './run-images.js';
import { createRunRegistry } from './run-registry.js';
import { updateDue } from './self-update.js';
import { checkMcp } from './mcp-health.js';
import { testConnection } from './connection-test.js';
import { convertManifest } from './github-app-setup.js';
import {
  configuredOauth,
  exchangeOauth,
  revokeOauth,
  saveOauthTokensWith,
  startOauth,
} from './oauth.js';
import { listModels } from './models-list.js';
import {
  localProviders,
  normalizeHook,
  readLocalObservation,
  setLocalObservation,
  type LocalProvider,
} from './local-observation.js';
import { captureLevel, readCaptureLevels, setCaptureLevel } from './local-observation-state.js';
import { applyTranscriptTail, followUpTranscripts, type OutboxEvent } from './transcript-events.js';
import { loadTranscript } from './transcript-load.js';
import { isTranscriptProvider, type TranscriptProvider } from './transcript-sources.js';
import {
  redact,
  changeRequestUrl,
  commentCommandSchema,
  openPullCommandSchema,
  mergeCommandSchema,
  MERGE_FEEDBACK,
  type MergeFeedback,
  revertCheckCommandSchema,
  boundDiffData,
  boundEventData,
  type AgentEvent,
  maintenanceSchema,
  mcpCheckCommandSchema,
  connectionTestCommandSchema,
  githubAppConvertCommandSchema,
  oauthExchangeCommandSchema,
  oauthRevokeCommandSchema,
  oauthStartCommandSchema,
  projectCloneCommandSchema,
  projectCreateCommandSchema,
  modelsListCommandSchema,
  loadTranscriptCommandSchema,
  localCaptureSchema,
  type MaintenanceResult,
  type RunInput,
  deniedReport,
  DEFAULT_MAX_DENIALS,
} from '@crewfloor/shared';
import { runExtensionCommand, scanExtensions } from './extensions.js';
const cfg = runnerConfig;
if (cfg.token.length < 24) throw new Error('Run pnpm setup before starting the runner');
assertSecureApiUrl(cfg.api);
// Created on first start; its public half goes out in every heartbeat so the browser can seal keys.
const { keyId, publicKey } = runnerKey();
for (const dir of ['journal', 'outbox', 'hooks', 'locks'])
  await fs.mkdir(path.join(cfg.state, dir), { recursive: true });
// A single host owner prevents two processes from executing the same journal.
const pidFile = path.join(cfg.state, 'runner.pid');
try {
  const pid = Number(await fs.readFile(pidFile, 'utf8'));
  try {
    process.kill(pid, 0);
    throw new Error('Host runner is already running');
  } catch (e: any) {
    if (e.code !== 'ESRCH') throw e;
  }
  await fs.unlink(pidFile);
} catch (e: any) {
  if (e.code !== 'ENOENT') throw e;
}
await fs.writeFile(pidFile, String(process.pid), { flag: 'wx', mode: 0o600 });
const runs = createRunRegistry();
type Decision = { yes: boolean; answers?: Record<string, string> };
const decisions = new Map<string, (decision: Decision) => void>();
const executing = new Set<string>();
const observationFile = path.join(cfg.state, 'observed-projects.json');
const observedProjects = new Set<string>(
  await fs
    .readFile(observationFile, 'utf8')
    .then(JSON.parse)
    .catch(() => []),
);
const maintenanceFile = path.join(cfg.state, 'maintenance.json');
// Validated so a damaged file cannot make every heartbeat fail.
let maintenance: MaintenanceResult | undefined = await fs
  .readFile(maintenanceFile, 'utf8')
  .then((text) => maintenanceSchema.safeParse(JSON.parse(text)).data)
  .catch(() => undefined);
// Set during a restore so the loop neither delivers events nor takes commands.
let paused = false;
let observationInFlight = false;
let lastObservation = 0;
// Installed plugins (#144) and CLAUDE.md sizes (#145d) are reported on start and every 10 minutes.
let lastPluginScan = 0;
let lastUpdateCheck = 0;
const errors: string[] = [];
let sequence = 0;
const sourceId = `runner:${randomUUID()}`;
async function api(endpoint: string, body?: unknown) {
  const response = await fetch(`${cfg.api}/api/v1/runner/${endpoint}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) {
    const detail = await response.json().then(
      (x: any) => x?.error,
      () => undefined,
    );
    throw new ApiError(
      `API ${endpoint}: ${response.status}${detail ? ` ${detail}` : ''}`,
      response.status,
    );
  }
  return response.json();
}
saveOauthTokensWith((tokens) => api('oauth/tokens', tokens));
async function atomic(file: string, value: unknown) {
  const tmp = file + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(value), { mode: 0o600 });
  await fs.rename(tmp, file);
}
async function emit(
  runId: string | null,
  type: AgentEvent['type'],
  data: Record<string, unknown>,
  bounded = boundEventData(type, data),
) {
  const id = randomUUID();
  await atomic(path.join(cfg.state, 'outbox', id + '.json'), {
    id,
    runId,
    sourceId,
    sequence: sequence++,
    type,
    data: bounded,
    at: new Date().toISOString(),
  });
}
/** #284: a tool event with its pictures stored apart; over the size limit it keeps its call's id. */
async function emitTool(
  runId: string,
  event: Record<string, unknown>,
  collect: ReturnType<typeof imageCollector>,
) {
  const { data, images } = await collect(event);
  const bounded = boundEventData('tool', data);
  const call = typeof data.id === 'string' ? { id: data.id } : {};
  await emit(runId, 'tool', data, { ...bounded, ...call, ...(images.length ? { images } : {}) });
}
type RunWorkspace = Awaited<ReturnType<typeof prepareWorkspace>>;
/** #225: the changes so far. The API keeps only the newest one of a run. */
const emitLiveDiff = (runId: string, cwd: string) => (diff: { text: string }) => {
  const data = { kind: 'diff', live: true, ...diff, path: cwd };
  return emit(runId, 'artifact', data, boundDiffData(data));
};
/** The run's final diff. It never fails the run: the agent's work is done either way (#177). */
async function emitDiff(runId: string, workspace: RunWorkspace) {
  const diff = await workspace.diff().catch(() => ({ text: 'Diff unavailable' }));
  const data = { kind: 'diff', ...diff, path: workspace.cwd };
  await emit(runId, 'artifact', data, boundDiffData(data));
}
/** #178: what a pull request needs, on its merge run; bounded by its own schema. */
async function emitFeedback(runId: string, feedback: MergeFeedback) {
  const data = redact({ kind: MERGE_FEEDBACK, feedback });
  await emit(runId, 'artifact', data, data);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let flushing = false;
async function flush() {
  if (flushing) return;
  flushing = true;
  try {
    await flushOutbox({
      dir: path.join(cfg.state, 'outbox'),
      rejectedDir: path.join(cfg.state, 'outbox-rejected'),
      send: (events) => api('events', events),
      report: (message) => {
        errors.push(redact(message));
        if (errors.length > 10) errors.shift();
      },
    });
  } finally {
    flushing = false;
  }
}
async function drain() {
  while (flushing) await sleep(100);
  await flush().catch(() => {});
  const left = await fs.readdir(path.join(cfg.state, 'outbox'));
  return !left.some((x) => x.endsWith('.json'));
}
const maintenanceDeps = {
  root,
  activeRuns: () => runs.size(),
  drain,
  setPaused: (value: boolean) => (paused = value),
};
const saveMaintenance = async (result: MaintenanceResult) => {
  maintenance = result;
  await atomic(maintenanceFile, result);
};
async function reconcile() {
  for (const name of await fs.readdir(path.join(cfg.state, 'journal'))) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(cfg.state, 'journal', name);
    const record = JSON.parse(await fs.readFile(file, 'utf8'));
    if (record.state === 'started') {
      if (['launch', 'merge-pr', 'pr-feedback'].includes(record.command.type))
        await emit(record.command.runId, 'status', {
          status: 'interrupted',
          error:
            'Runner restarted during an uncertain execution. Review work before explicitly retrying.',
        });
      await atomic(file, { ...record, state: 'interrupted' });
    }
  }
  // Retain locks after an uncertain crash: a provider child might have survived.
  // A new Git retry has a new worktree. Non-Git recovery requires inspecting the
  // old process and explicitly releasing its lock; it is never silently replayed.
}
async function execute(command: any) {
  const file = path.join(cfg.state, 'journal', command.id + '.json');
  if (executing.has(command.id)) return;
  executing.add(command.id);
  try {
    try {
      await fs.access(file);
      await api(`commands/${command.id}/ack`, {});
      return;
    } catch (e: any) {
      if (e.code !== 'ENOENT') throw e;
    }
    // Durable intent precedes acknowledgment and every effect.
    await atomic(file, { state: 'started', command });
    await api(`commands/${command.id}/ack`, {});
    if (command.type === 'launch') {
      const input = command.payload as RunInput;
      const controller = runs.start(input.id);
      let workspace: RunWorkspace | undefined;
      let live: Awaited<ReturnType<typeof liveDiff>> | undefined;
      let codeHost: RunGithub | undefined;
      let apps: Awaited<ReturnType<typeof openMcpApps>> | undefined;
      let browser: Awaited<ReturnType<typeof openBrowser>> | undefined;
      try {
        if (controller.signal.aborted) throw new Error('Cancelled before execution');
        // The OpenRouter loop has no file system or shell: no worktree, folder lock or diff.
        const loop = input.provider === 'openrouter';
        const fresh = loop ? null : await freshBase(input);
        workspace = fresh
          ? await prepareWorkspace({ ...input, baseRef: fresh.baseRef ?? input.baseRef })
          : undefined;
        const repo = workspace && (await githubRepo(workspace.cwd));
        await emit(input.id, 'status', {
          status: 'running',
          ...(workspace ? { worktree: workspace.cwd } : {}),
          ...(repo ? { repo } : {}),
        });
        // #8b: a project on a GitHub App: the run's own token, never the host's GitHub login.
        if (workspace && input.githubApp) {
          if (repo) codeHost = await startRunGithub(input.githubApp, repo);
          else
            await emit(input.id, 'error', {
              message: `GitHub App ${input.githubApp.name}: origin is not a github.com repository, so this run has no App token`,
            });
        }
        // #77: a project on a GitLab or Bitbucket sign-in: the run pushes as that account.
        if (workspace && input.codeHost) {
          codeHost = await startRunCodeHost(input.codeHost, workspace.cwd);
          if (!codeHost)
            await emit(input.id, 'error', {
              message: `Connection ${input.codeHost.name}: origin is not a repository on its server, so this run has no token from it`,
            });
        }
        for (const message of fresh?.notes ?? []) await emit(input.id, 'error', { message });
        for (const slug of workspace?.projectSkills ?? [])
          await emit(input.id, 'error', {
            message: `Skill ${slug}: the project has its own copy, which this run uses instead of the library's`,
          });
        // One inbox item per request; an answered question also carries the user's answers (#42).
        const ask = async (request: Record<string, unknown>): Promise<Decision> => {
          if (controller.signal.aborted) return { yes: false };
          const approvalId = randomUUID();
          const decision = new Promise<Decision>((resolve) => {
            const onAbort = () => {
              decisions.delete(approvalId);
              resolve({ yes: false });
            };
            controller.signal.addEventListener('abort', onAbort, { once: true });
            decisions.set(approvalId, (d) => {
              controller.signal.removeEventListener('abort', onAbort);
              decisions.delete(approvalId);
              resolve(d);
            });
          });
          await emit(input.id, 'approval', { approvalId, ...request });
          const result = await decision;
          if (!controller.signal.aborted) await emit(input.id, 'status', { status: 'running' });
          return result;
        };
        const approveInstall = async (question: string) =>
          (await ask({ kind: 'question', title: question, question })).yes;
        const note = (message: string) =>
          emit(input.id, 'message', { kind: 'progress', text: message });
        // #28: in a new worktree; a continuation has what the first run set up, unless that failed.
        // Read-only branches share their folder (#139), so they never set it up side by side.
        const setUp =
          !input.worktree || (!input.readOnly && workspace && (await setupPending(workspace.cwd)));
        if (workspace && input.setupCommand && setUp) {
          await emit(input.id, 'status', { status: 'running', setup: input.setupCommand });
          const output = await setUpProject({
            command: input.setupCommand,
            cwd: workspace.cwd,
            signal: controller.signal,
            approve: approveInstall,
            note,
          });
          await emit(input.id, 'status', {
            status: 'running',
            setup: input.setupCommand,
            setupOutput: output.slice(-2000),
          });
        }
        if (await ensureAgentProgram(input, { approve: approveInstall, note }))
          await refreshOptional();
        for (const name of input.mcpUnconfigured ?? [])
          await emit(input.id, 'error', { message: `MCP server ${name} is not configured` });
        // Uninstalled since the last scan: the run goes ahead without it, as with MCP placeholders.
        const plugins = await installedPlugins(input.plugins);
        for (const name of plugins.missing)
          await emit(input.id, 'error', {
            message: `Plugin ${name} is not installed on this host`,
          });
        // #109: an unattended step stops as `blocked` after too many refused actions.
        const denials = denialBudget(
          input.unattended ? (input.maxDenials ?? DEFAULT_MAX_DENIALS) : null,
        );
        const collectImages = imageCollector(
          runImageUploader(
            { api: cfg.api, runId: input.id, runToken: input.platformToken ?? '' },
            fetch,
          ),
          workspace?.cwd,
        );
        const context = withPermissions(
          input.permissions,
          {
            signal: AbortSignal.any([controller.signal, denials.signal]),
            unattended: input.unattended === true,
            onDenied: denials.add,
            emit: async (type, data) => {
              // Codex reports a diff of its own turn; the folder's diff has the whole run.
              const own = type === 'artifact' && data.kind === 'diff';
              if (type === 'tool') await emitTool(input.id, data, collectImages);
              else if (!own || !live) await emit(input.id, type, data);
              if (own || (type === 'tool' && data.phase === 'completed')) live?.touch();
            },
            approve: async (request) => (await ask(request)).yes,
            answer: async (request) => {
              const { yes, answers } = await ask(request);
              return yes && answers ? answers : null;
            },
          },
          input.commandRules,
          input.browser,
        );
        const adapter = loop
          ? openrouterAdapter
          : input.provider === 'codex'
            ? codexAdapter
            : input.provider === 'acp'
              ? acpAdapter
              : usesClaudeSdk(input)
                ? claudeSdkAdapter
                : claudeAdapter;
        // #174: the agent reaches its apps through this runner, which alone holds their tokens.
        apps = input.mcpServers && (await openMcpApps(input.mcpServers));
        browser = await openBrowser(
          input,
          { plugins: plugins.usable, mcpServers: apps?.servers ?? input.mcpServers },
          workspace?.cwd,
        );
        if (browser.missing) await emit(input.id, 'error', { message: browser.missing });
        const stoppedByDenials = () => denials.stopped && !controller.signal.aborted;
        if (workspace?.comparable)
          live = await liveDiff(workspace.diff, emitLiveDiff(input.id, workspace.cwd));
        try {
          await adapter.run(
            {
              ...input,
              path: workspace?.cwd ?? input.path,
              instructions: withInstallPrompt(input),
              plugins: browser.plugins,
              ...(browser.mcpServers ? { mcpServers: browser.mcpServers } : {}),
              browser: browser.browser,
              // #17: an extension's variables, never over the run's own code host sign-in.
              ...(codeHost ? { runEnv: { ...input.runEnv, ...codeHost.env } } : {}),
            },
            context,
          );
        } catch (e) {
          // The provider stopped because the budget's signal aborted it: not a failure of the run.
          if (!stoppedByDenials()) throw e;
        }
        if (stoppedByDenials()) {
          const report = deniedReport(denials.denied);
          await emit(input.id, 'message', { kind: 'report', text: report.summary, report });
        }
        await live?.stop();
        if (workspace) await emitDiff(input.id, workspace);
        await emit(input.id, 'status', {
          status: controller.signal.aborted ? 'cancelled' : 'completed',
        });
      } catch (e: any) {
        await live?.stop();
        if (workspace) await emitDiff(input.id, workspace);
        // #100: a used-up plan limit holds the work until the reset; it is not a failure of the work.
        const limit = controller.signal.aborted ? null : providerLimitFrom(e);
        await emit(input.id, 'status', {
          status: controller.signal.aborted ? 'cancelled' : 'failed',
          error: e.message,
          // A budget stop is final: the API marks the run, it is never retried.
          ...(e instanceof BudgetStop ? { reason: 'budget' } : {}),
          ...(limit ? { reason: 'provider_limit', resetsAt: limit.resetsAt } : {}),
        });
      } finally {
        apps?.close();
        await browser?.close().catch(() => undefined);
        await codeHost?.close().catch(() => undefined);
        await workspace?.release();
        runs.finish(input.id);
      }
    } else if (command.type.startsWith('extension.')) {
      await runExtensionCommand(command, api);
    } else if (command.type === 'cancel') {
      // No live or starting execution: the outcome is unknown, so never report cancelled.
      if (runs.cancel(command.payload.runId) === 'orphan')
        await emit(command.payload.runId, 'status', {
          status: 'interrupted',
          error:
            'Cancel found no live execution for this run on the runner; review its worktree before retrying.',
        });
    } else if (command.type === 'approval') {
      decisions.get(command.payload.approvalId)?.({
        yes: command.payload.decision === 'allow',
        ...(command.payload.answers ? { answers: command.payload.answers } : {}),
      });
    } else if (command.type === 'discover-skills') await api('catalog', await discoverSkills());
    else if (command.type === 'discover-mcp')
      await api('mcp-catalog', await discoverMcp(cfg.roots));
    else if (command.type === 'discover-plugins') {
      await api('plugins', await pluginReport());
      await api('plugins', await pluginUpdates());
    } else if (command.type === 'plugin.job')
      await api(`plugin-jobs/${command.id}`, await runPluginJob(command.payload));
    else if (command.type === 'check-mcp') {
      const { id, server, signIn } = mcpCheckCommandSchema.parse(command.payload);
      const result = signIn ? await checkMcpApp(server, signIn) : await checkMcp(server);
      await api(`mcp-servers/${id}/health`, result);
    } else if (command.type === 'tracker.discover') {
      await api(`tracker-queries/${command.id}`, await runTrackerQuery(command.payload));
    } else if (command.type === 'connection.test') {
      const test = connectionTestCommandSchema.parse(command.payload);
      const result = await testConnection(test);
      await api(`connections/${test.connectionId}/test`, { commandId: command.id, ...result });
    } else if (command.type === 'github-app.convert') {
      const { code } = githubAppConvertCommandSchema.parse(command.payload);
      await api(`github-app/${command.id}`, await convertManifest(code));
    } else if (command.type === 'oauth.start') {
      const start = oauthStartCommandSchema.parse(command.payload);
      await api(`oauth/attempts/${start.attemptId}/start`, await startOauth(start));
    } else if (command.type === 'oauth.exchange') {
      const exchange = oauthExchangeCommandSchema.parse(command.payload);
      await api(`oauth/attempts/${exchange.attemptId}/result`, await exchangeOauth(exchange));
    } else if (command.type === 'oauth.revoke') {
      await revokeOauth(oauthRevokeCommandSchema.parse(command.payload).connection);
    } else if (command.type === 'project.create') {
      const project = projectCreateCommandSchema.parse(command.payload);
      const error = await createProjectFolder(project).then(
        () => null,
        (e: Error) => e.message.slice(0, 5000),
      );
      await api(`projects/${project.projectId}/folder`, { commandId: command.id, error });
    } else if (command.type === 'project.clone') {
      const clone = projectCloneCommandSchema.parse(command.payload);
      const error = await cloneProject(clone).then(
        () => null,
        (e: Error) => redact(e.message).slice(0, 5000),
      );
      await api(`projects/${clone.projectId}/folder`, { commandId: command.id, error });
    } else if (command.type === 'models.list') {
      const list = modelsListCommandSchema.parse(command.payload);
      await api('model-catalog', { commandId: command.id, ...(await listModels(list)) });
    } else if (command.type === 'import-skill')
      await api('import', {
        source: command.payload.path,
        content: await readDiscoveredSkill(command.payload.path),
      });
    else if (command.type === 'observe-local') {
      if (!localProviders.includes(command.payload.provider))
        throw new Error('Invalid observation provider');
      await setLocalObservation(command.payload.provider, command.payload.enabled === true);
    } else if (command.type === 'observe-capture') {
      const { provider, level } = localCaptureSchema.parse(command.payload);
      await setCaptureLevel(provider, level);
    } else if (command.type === 'load-transcript') {
      const payload = loadTranscriptCommandSchema.parse(command.payload);
      if ((await captureLevel(payload.provider)) !== 'full')
        throw new Error('Transcripts are read at the Full transcript capture level only');
      await loadTranscript(payload, (event) =>
        atomic(path.join(cfg.state, 'outbox', event.id + '.json'), event),
      );
    } else if (command.type === 'observe') {
      const cwd = await validateProject(command.payload.path);
      if (command.payload.installHooks) await installHooks(cwd);
      observedProjects.add(cwd);
      await atomic(observationFile, [...observedProjects]);
      await discoverCodex(cwd, (type, data) => emit(null, type, data));
    } else if (command.type === 'backup')
      await recordMaintenance(
        'backup',
        undefined,
        async () => backup(maintenanceDeps),
        saveMaintenance,
      );
    else if (command.type === 'merge-pr') {
      const merge = mergeCommandSchema.parse(command.payload);
      try {
        const token = await codeHostToken(merge, MERGE_PERMISSIONS);
        const sha = await mergePullRequest(merge, token, fetch, () =>
          codeHostToken(merge, LOGS_PERMISSIONS),
        );
        await emit(merge.runId, 'artifact', {
          kind: 'merge',
          pr: changeRequestUrl(merge.host, merge.owner, merge.repo, merge.number, merge.baseUrl),
          sha,
        });
        await emit(merge.runId, 'status', { status: 'completed' });
      } catch (e: any) {
        if (e instanceof NeedsWorkError) await emitFeedback(merge.runId, e.feedback);
        await emit(merge.runId, 'status', { status: 'failed', error: redact(e.message) });
      }
    } else if (command.type === 'comment-pr') {
      // #276: best effort. The review is stored already, so a refusal is a note on its run.
      const comment = commentCommandSchema.parse(command.payload);
      const { host, owner, repo, number, baseUrl } = comment;
      const url = changeRequestUrl(host, owner, repo, number, baseUrl);
      const text = await postComment(comment, () =>
        codeHostToken(comment, COMMENT_PERMISSIONS),
      ).then(
        () => `Posted this result on ${url}`,
        (e: Error) => `Could not post this result on ${url}: ${e.message}`,
      );
      await emit(comment.runId, 'message', { kind: 'review_comment', text: redact(text) });
    } else if (command.type === 'open-pull') {
      const open = openPullCommandSchema.parse(command.payload);
      try {
        // A message without a kind is the run's answer: later steps find the link in it.
        await emit(open.runId, 'message', { text: redact(await openPullRequest(open)) });
        await emit(open.runId, 'status', { status: 'completed' });
      } catch (e: any) {
        await emit(open.runId, 'status', { status: 'failed', error: redact(e.message) });
      }
    } else if (command.type === 'pr-feedback') {
      // #178: a person sent the pull request back; this only reads, it never merges.
      const merge = mergeCommandSchema.parse(command.payload);
      const logs = () => codeHostToken(merge, LOGS_PERMISSIONS);
      const token = () => codeHostToken(merge, MERGE_PERMISSIONS);
      const feedback = await collectSentBack(merge, token, fetch, logs);
      await emitFeedback(merge.runId, feedback);
      const error = redact(new NeedsWorkError(feedback).message);
      await emit(merge.runId, 'status', { status: 'failed', error });
    } else if (command.type === 'check-reverts') {
      // Read-only: a failed item stays unchecked and is asked again on the next hourly command.
      const checked = [];
      const failed: string[] = [];
      for (const item of revertCheckCommandSchema.parse(command.payload).merges) {
        try {
          const token = await codeHostToken(item, REVERT_PERMISSIONS);
          checked.push({ runId: item.runId, revertedBy: await findRevert(item, token) });
        } catch (e: any) {
          failed.push(`${item.owner}/${item.repo}#${item.number}: ${e.message}`);
        }
      }
      await api('reverts', { checked });
      if (failed.length)
        throw new Error(`Revert check failed for ${failed.length} merge(s); ${failed[0]}`);
    } else if (command.type === 'task-source-sync')
      await syncTaskSource(
        command.payload,
        (id, body) => api(`task-sources/${id}/sync`, body),
        (id, error, leaseId) => api(`task-sources/${id}/failure`, { error, leaseId }),
        (id, body) => api(`task-sources/${id}/comments`, body),
      );
    else if (command.type === 'restore')
      await recordMaintenance(
        'restore',
        command.payload.file,
        () => restore(command.payload.file, maintenanceDeps).then(() => undefined),
        saveMaintenance,
      );
    await atomic(file, { state: 'done', command });
  } catch (e: any) {
    if (command.type === 'launch' && !runs.get(command.runId)) {
      await emit(command.runId, 'status', {
        status: 'interrupted',
        error: `Dispatch was not safely acknowledged: ${e.message}`,
      });
      await atomic(file, { state: 'interrupted', command });
    }
    errors.push(redact(e.message));
    if (errors.length > 10) errors.shift();
    console.error(redact(e.message));
  } finally {
    executing.delete(command.id);
    if (command.type === 'launch') runs.release(command.runId);
  }
}
async function hooks() {
  for (const name of (await fs.readdir(path.join(cfg.state, 'hooks'))).filter((x) =>
    x.endsWith('.json'),
  )) {
    const file = path.join(cfg.state, 'hooks', name);
    try {
      const item = JSON.parse(await fs.readFile(file, 'utf8'));
      const provider = (item.provider || 'claude') as LocalProvider;
      if (!localProviders.includes(provider)) throw new Error('Invalid hook provider');
      // The current level decides, so lowering it also drops content queued before the change.
      const level = item.global ? await captureLevel(provider) : 'status';
      let data = normalizeHook(provider, item.data, level);
      if (data) {
        if (item.global) {
          if (!(await readLocalObservation())[provider]) throw new Error('Observation disabled');
          // Observation never grants execution access to a discovered folder.
          data.path = await fs.realpath(data.path);
          if (!(await fs.stat(data.path)).isDirectory()) throw new Error('Not a local directory');
        } else await validateProject(data.path);
        const tail =
          item.global && isTranscriptProvider(provider) && level === 'full'
            ? await applyTranscriptTail(data, item.at, provider)
            : null;
        if (tail) data = tail.data;
        await atomic(path.join(cfg.state, 'outbox', item.id + '.json'), {
          id: item.id,
          runId: null,
          sourceId: `hook:${item.id}`,
          sequence: 0,
          type: 'session',
          at: item.at,
          data: boundEventData('session', data),
        });
        if (tail) await queueTranscript(tail);
      }
    } catch {
      /* Best-effort discovery or cleanup: unavailable sources are skipped. */
    }
    await fs.unlink(file);
  }
}
/** Outbox first, then the read offsets: a crash in between re-sends items the API then drops. */
async function queueTranscript(tail: { events: OutboxEvent[]; commit: () => Promise<void> }) {
  for (const event of tail.events)
    await atomic(path.join(cfg.state, 'outbox', event.id + '.json'), event);
  await tail.commit();
}
async function transcriptFollowUp() {
  const observed = await readLocalObservation();
  const full: TranscriptProvider[] = [];
  for (const provider of ['claude', 'codex'] as const)
    if (observed[provider] && (await captureLevel(provider)) === 'full') full.push(provider);
  if (full.length) await queueTranscript(await followUpTranscripts(Date.now(), full));
}
await reconcile();
const findCodex = () =>
  exec(cfg.codex, ['--version'])
    .then((r) => r.stdout.trim())
    .catch(() => null);
const codexVersion = await findCodex();
const claudeVersion = await exec(cfg.claude, ['--version'])
  .then((r) => r.stdout.trim())
  .catch(() => null);
// #114: optional; only ACP agents need it, so a missing binary never blocks other runtimes.
const findOpencode = () =>
  exec(cfg.opencode, ['--version'])
    .then((r) => r.stdout.trim().split('\n')[0].slice(0, 100))
    .catch(() => null);
const opencodeVersion = await findOpencode();
const providers = {
  opencode: {
    installed: !!opencodeVersion,
    version: opencodeVersion,
    ready: !!opencodeVersion,
    optional: true,
    authentication: 'Connection key or OpenCode sign-in, checked when starting a run',
  },
  codex: {
    installed: !!codexVersion,
    version: codexVersion,
    testedVersion: CODEX_TESTED_VERSION,
    ready: !!codexVersion,
    authentication: 'Checked when starting a run',
  },
  claude: {
    installed: !!claudeVersion,
    version: claudeVersion,
    testedVersion: CLAUDE_TESTED_VERSION,
    // The SDK is pinned exactly, so the installed version is the tested one.
    sdkVersion: CLAUDE_SDK_TESTED_VERSION,
    ready: !!claudeVersion,
    authentication: process.env.ANTHROPIC_API_KEY
      ? 'CLI using host API key; API-key agents run on the Agent SDK'
      : 'Checked by Claude CLI when starting a run; API-key agents run on the Agent SDK',
  },
  cursor: {
    ready: false,
    observationOnly: true,
    authentication: 'Local monitoring available; managed execution planned',
  },
  deepseek: { ready: false, planned: true },
};
let stopped = false;
/** Settings › Runtimes shows a program that a run just installed without a restart of the runner. */
async function refreshOptional() {
  const [codex, opencode] = await Promise.all([findCodex(), findOpencode()]);
  Object.assign(providers.codex, { installed: !!codex, version: codex, ready: !!codex });
  Object.assign(providers.opencode, {
    installed: !!opencode,
    version: opencode,
    ready: !!opencode,
  });
}
// The API names the connection refs it knows in each heartbeat reply; the next beat reports them.
let credentialRefs: unknown = [];
// #67: only the default runner reports host-level scans; the heartbeat reply says which it is.
let isDefault = false;
async function loop() {
  while (!stopped) {
    try {
      let latest: unknown;
      if (paused) {
        await sleep(500);
        continue;
      }
      await hooks();
      await transcriptFollowUp();
      // An event the API cannot store must not take the heartbeat down with it: the runner
      // would show offline while it keeps working. The files stay and are retried.
      await flush().catch((e: Error) => {
        console.error(redact(e.message));
        errors.push(redact(`Events not delivered, retrying: ${e.message}`));
        if (errors.length > 10) errors.shift();
      });
      ({
        credentialRefs,
        isDefault = false,
        runnerVersion: latest,
      } = await api('heartbeat', {
        protocolVersion: 1,
        // Looked up each time: Chrome may be installed while the runner runs.
        providers: { ...providers, browser: await browserReport() },
        connections: connectionStatus(credentialRefs),
        sealKey: { keyId, publicKey },
        oauthProviders: configuredOauth(),
        projectRoots: cfg.roots,
        localObservation: await readLocalObservation(),
        localCapture: await readCaptureLevels(),
        activeRunIds: runs.ids(),
        errors,
        backups: await listBackups(root),
        ...(maintenance ? { maintenance } : {}),
      }));
      // Before new commands are taken: they wait in the control plane until the new version asks.
      if (updateDue(latest, !executing.size && !runs.size(), process.uptime() * 1000)) {
        console.log('Restarting to update to the version of the control plane');
        return stop();
      }
      const commands = await api('commands');
      // Claim every launch first, so a cancel in the same batch defers instead of orphaning it.
      for (const c of commands) if (c.type === 'launch') runs.claim(c.runId);
      for (const c of commands) void execute(c);
      if (Date.now() - lastPluginScan > 600000) {
        lastPluginScan = Date.now();
        // A failed report is retried at the next scan; the API keeps the last one meanwhile.
        // Host plugins are the default runner's; every runner measures its own projects (#55).
        const checkUpdates = isDefault && Date.now() - lastUpdateCheck > 86_400_000;
        if (checkUpdates) lastUpdateCheck = Date.now();
        const scans = [
          ...(isDefault ? [() => pluginReport().then((report) => api('plugins', report))] : []),
          // #4: once a day, only to show that a newer version exists.
          ...(checkUpdates ? [() => pluginUpdates().then((report) => api('plugins', report))] : []),
          () =>
            api('projects')
              .then((projects) => projectFilesReport(projects))
              .then((report) => api('project-files', report)),
          ...scanExtensions(api),
        ];
        for (const scan of scans)
          void scan().catch((e: Error) => {
            errors.push(redact(e.message));
            if (errors.length > 10) errors.shift();
          });
      }
      const globalObservation = await readLocalObservation();
      if (
        !observationInFlight &&
        (observedProjects.size || globalObservation.codex) &&
        Date.now() - lastObservation > 60000
      ) {
        observationInFlight = true;
        lastObservation = Date.now();
        void (async () => {
          try {
            if (globalObservation.codex)
              await discoverCodex(undefined, (type, data) => emit(null, type, data));
            else
              for (const cwd of observedProjects) {
                await validateProject(cwd);
                await discoverCodex(cwd, (type, data) => emit(null, type, data));
              }
          } catch (e: any) {
            errors.push(redact(e.message));
            if (errors.length > 10) errors.shift();
          } finally {
            observationInFlight = false;
          }
        })();
      }
    } catch (e: any) {
      console.error(redact(e.message));
    }
    await sleep(2000);
  }
}
async function stop() {
  if (stopped) return;
  stopped = true;
  runs.abortAll();
  const deadline = Date.now() + 5000;
  while (runs.size() && Date.now() < deadline) await sleep(100);
  await flush().catch(() => {});
  await fs.unlink(pidFile).catch(() => {});
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
console.log('Host runner ready; credentials stay on this machine');
await loop();
