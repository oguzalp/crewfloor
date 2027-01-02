import dotenv from 'dotenv';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { CredentialCarrier, RunInput, RunMcpServer } from '@crewfloor/shared';
import { binFolder } from './install-program.js';
import { openSecret, runnerKey, type RunnerKey } from './runner-key.js';
export const root = path.resolve(import.meta.dirname, '../../..');
dotenv.config({ path: path.join(root, '.env'), quiet: true });
export const runnerConfig = {
  api: process.env.API_URL || 'http://127.0.0.1:4310',
  token: process.env.RUNNER_TOKEN || '',
  state: path.resolve(root, process.env.RUNNER_STATE_DIR || '.local/runner'),
  // #19: outside any checkout, so a run never picks up Crewfloor's own ESLint, Vitest or tsconfig.
  worktrees: path.resolve(
    (process.env.RUNNER_WORKTREE_DIR || '~/.crewfloor/worktrees').replace(
      /^~(?=$|\/)/,
      os.homedir(),
    ),
  ),
  /** Programs that a person allowed Crewfloor to install, for every run on this machine. */
  tools: path.join(os.homedir(), '.crewfloor', 'tools'),
  roots: (process.env.PROJECT_ROOTS || '~/Projects')
    .split(',')
    .map((x) => path.resolve(x.trim().replace(/^~/, os.homedir()))),
  codex: process.env.CODEX_BIN || 'codex',
  claude: process.env.CLAUDE_BIN || 'claude',
  opencode: process.env.OPENCODE_BIN || 'opencode',
};
// Last, so a program that the machine has itself wins. Every run and setup command inherits it.
process.env.PATH = [process.env.PATH, binFolder(runnerConfig.tools)]
  .filter(Boolean)
  .join(path.delimiter);
/**
 * #14: files that hold this runner's credentials, which decide() keeps from every agent. Paths
 * under the home folder are listed in their `~/` form too, as a shell command may write them.
 */
export function credentialPaths(home = os.homedir()) {
  const files = [path.join(root, '.env'), path.join(home, '.crewfloor', 'runner-key')];
  return files.flatMap((f) => (f.startsWith(`${home}/`) ? [f, `~${f.slice(home.length)}`] : [f]));
}

// #266: held in memory only, so no child process (git hooks included) inherits it.
delete process.env.RUNNER_TOKEN;

/** #67: the runner bearer crosses the network in clear unless the API is HTTPS or on this host. */
export function assertSecureApiUrl(api: string) {
  const url = new URL(api);
  if (url.protocol === 'https:' || ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    return;
  throw new Error(`API_URL must use https:// unless it is a loopback host; got ${url.origin}`);
}

export const OPENROUTER_ANTHROPIC_URL = 'https://openrouter.ai/api';

/**
 * A connection's OpenRouter base without a trailing `/v1`: the runner appends `/v1/...` itself and
 * Claude Code does too, but the settings form suggests `https://openrouter.ai/api/v1`.
 */
export const openrouterBase = (baseUrl: string | null | undefined) =>
  (baseUrl?.trim() || OPENROUTER_ANTHROPIC_URL).replace(/\/+$/, '').replace(/\/v1$/, '');

/** Configured or missing per connection ref the API named; never the value itself. */
export function connectionStatus(refs: unknown): Record<string, boolean> {
  if (!Array.isArray(refs)) return {};
  return Object.fromEntries(
    refs
      .filter((ref): ref is string => typeof ref === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(ref))
      .map((ref) => [ref, !!process.env[ref]]),
  );
}

export const controlPlaneSecrets = [
  'APP_TOKEN',
  'RUNNER_TOKEN',
  'DATABASE_URL',
  'TEST_DATABASE_URL',
  // A personal API token (#177) for external agents; Crewfloor's own runs never get it.
  'CREWFLOOR_TOKEN',
  // The private key that opens sealed connections (#219).
  'CREWFLOOR_RUNNER_KEY',
  // The secrets of your own OAuth apps (#9): only the runner's token calls use them.
  'LINEAR_OAUTH_CLIENT_SECRET',
  'ASANA_OAUTH_CLIENT_SECRET',
  'NOTION_OAUTH_CLIENT_SECRET',
  'JIRA_OAUTH_CLIENT_SECRET',
  'GITLAB_OAUTH_CLIENT_SECRET',
  'BITBUCKET_OAUTH_CLIENT_SECRET',
];

/**
 * A connection's key, resolved on this host only: a sealed key is opened with the runner key, else
 * its host variable is read. Control-plane variables are never resolved. Errors name the connection,
 * never the value.
 */
export function resolveSecret(connection: CredentialCarrier, key?: RunnerKey) {
  // Its content is a token set, not a key: connectionSecret() (oauth.ts) reads and refreshes it.
  if (connection.credentialSource === 'oauth')
    throw new Error(`Connection "${connection.name}" is an OAuth sign-in, not a key`);
  return openCarrier(connection, key);
}

/** The carrier's raw content, whatever its source. */
export function openCarrier(connection: CredentialCarrier, key?: RunnerKey) {
  if (connection.sealed) {
    // Outside the try: an unreadable key file is its own error, not "re-enter the key".
    const opener = key ?? runnerKey();
    try {
      return openSecret(connection.sealed, connection.keyId, opener);
    } catch (e: any) {
      throw new Error(
        connection.kind === 'mcp_app'
          ? `The sign-in of "${connection.name}" cannot be read: ${e.message}. Connect it again on Apps (MCP)`
          : `Connection "${connection.name}" cannot be read: ${e.message}. Re-enter the key in Settings › Connections`,
        { cause: e },
      );
    }
  }
  const ref = connection.credentialRef;
  const value = ref && !controlPlaneSecrets.includes(ref) ? process.env[ref] : undefined;
  if (!value) throw new Error(`Connection "${connection.name}" is not configured on this host`);
  return value;
}

/** #8b: applies a run's own variables (the App token, the bot identity) over the child env. */
export function withRunEnv(env: NodeJS.ProcessEnv, input: Pick<RunInput, 'runEnv'>) {
  for (const [key, value] of Object.entries(input.runEnv ?? {}))
    if (value === null) delete env[key];
    else env[key] = value;
  return env;
}

/**
 * Do not give provider child processes the application's control-plane secrets. An API-key
 * connection is resolved on this host here, so its value never leaves this machine.
 */
export function providerEnvironment(
  provider: 'codex' | 'claude',
  connection?: RunInput['connection'],
) {
  const env = { ...process.env };
  for (const key of controlPlaneSecrets) delete env[key];
  if (provider === 'codex') delete env.ANTHROPIC_API_KEY;
  if (!connection || connection.kind.endsWith('_local_login')) return env;
  const secret = resolveSecret(connection);
  // The child gets the credential only under the provider's own variable names.
  if (connection.credentialRef) delete env[connection.credentialRef];
  delete env.ANTHROPIC_BASE_URL;
  delete env.ANTHROPIC_AUTH_TOKEN;
  if (connection.kind === 'anthropic_key') env.ANTHROPIC_API_KEY = secret;
  else if (connection.kind === 'openrouter_key') {
    env.ANTHROPIC_BASE_URL = openrouterBase(connection.baseUrl);
    env.ANTHROPIC_AUTH_TOKEN = secret;
    // An empty key stops Claude Code from preferring a host Anthropic key over OpenRouter.
    env.ANTHROPIC_API_KEY = '';
  }
  return env;
}

export type ResolvedMcpServer = RunMcpServer & {
  env: Record<string, string>;
  headers: Record<string, string>;
};

/**
 * Resolves each granted MCP server's env and header refs from the host environment, before any
 * provider call; a missing ref fails the run naming the server and the variable.
 */
export function mcpServerEnvironment(servers: RunMcpServer[] = []): ResolvedMcpServer[] {
  return servers.map((server) => {
    const value = (ref: string) => {
      const found = controlPlaneSecrets.includes(ref) ? undefined : process.env[ref];
      if (!found)
        throw new Error(`MCP server "${server.name}" needs ${ref}, which is not set on this host`);
      return found;
    };
    const resolve = (refs: Record<string, string>) =>
      Object.fromEntries(Object.entries(refs).map(([name, ref]) => [name, value(ref)]));
    const headers = resolve(server.headerRefs);
    if (server.bearerTokenRef) headers.Authorization = `Bearer ${value(server.bearerTokenRef)}`;
    // #174: an app behind this runner's relay.
    if (server.relayToken) headers.Authorization = `Bearer ${server.relayToken}`;
    return { ...server, env: resolve(server.envRefs), headers };
  });
}

const platformScript = fileURLToPath(new URL('./platform-mcp.ts', import.meta.url));
const tsxLoader = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

/**
 * The platform MCP server `crewfloor` for a run (#47), or none when the launch carries no run
 * token. The run token goes only into this server's own env; the provider gets the whole spec over a
 * channel that is neither argv nor its env (SDK initialize, a 0600 file, Codex thread config).
 */
export function platformMcpServer(input: RunInput): ResolvedMcpServer | undefined {
  if (!input.platformToken) return undefined;
  return {
    name: 'crewfloor',
    transport: 'stdio',
    command: process.execPath,
    args: ['--import', tsxLoader, platformScript],
    url: null,
    envRefs: {},
    headerRefs: {},
    bearerTokenRef: null,
    tools: null,
    env: {
      CREWFLOOR_API_URL: runnerConfig.api,
      CREWFLOOR_RUN_ID: input.id,
      CREWFLOOR_RUN_TOKEN: input.platformToken,
      // #159: where `add_deliverable` may read, and this runner's own files it never may.
      // An OpenRouter agent has no file access, so it only hands over text.
      ...(input.path && input.provider !== 'openrouter'
        ? { CREWFLOOR_RUN_FOLDER: input.path, CREWFLOOR_TOOLS_DIR: runnerConfig.tools }
        : {}),
      ...(input.suggestNotes ? { CREWFLOOR_SUGGEST_NOTES: '1' } : {}),
      CREWFLOOR_PRIVATE_FILES: JSON.stringify(credentialPaths().filter((f) => !f.startsWith('~'))),
    },
    headers: {},
  };
}

/** The run's MCP servers plus the platform server; a registry server of that name gives way. */
export function runMcpServers(input: RunInput) {
  const platform = platformMcpServer(input);
  const servers = mcpServerEnvironment(input.mcpServers);
  return platform ? [...servers.filter((s) => s.name !== platform.name), platform] : servers;
}
