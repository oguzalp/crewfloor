import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import {
  BROWSER_PLUGIN,
  BROWSER_SERVER,
  redact,
  type BrowserReport,
  type RunInput,
  type RunMcpServer,
} from '@crewfloor/shared';

/** Installs Google Chrome, which Playwright MCP uses unless told otherwise. */
export const BROWSER_INSTALL = 'npx playwright install chrome';
/** Playwright MCP's own variable for another browser program. */
const chosenProgram = () => process.env.PLAYWRIGHT_MCP_EXECUTABLE_PATH;

/** Where Playwright looks for Chrome (its registry's `chrome` channel). */
function chromePaths(platform = process.platform) {
  if (platform === 'darwin')
    return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  if (platform === 'win32')
    return ['LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)']
      .map((name) => process.env[name])
      .filter((dir): dir is string => !!dir)
      .map((dir) => path.join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  return ['/opt/google/chrome/chrome'];
}

/** #285: whether this machine has a browser for its agents; reported with every heartbeat. */
export async function browserReport(
  paths = chosenProgram() ? [chosenProgram()!] : chromePaths(),
): Promise<BrowserReport> {
  const found = await Promise.all(
    paths.map((file) =>
      fs.access(file, fs.constants.X_OK).then(
        () => true,
        () => false,
      ),
    ),
  );
  return { ready: found.includes(true), install: BROWSER_INSTALL };
}

/**
 * No window, and a profile in memory only: without `--isolated` a second browser on the machine
 * fails with "Browser is already in use".
 */
function ownBrowserArgs(args: string[]) {
  const program = chosenProgram();
  const extra = ['--headless', '--isolated'].filter((x) => !args.includes(x));
  if (program && !args.includes('--executable-path')) extra.push('--executable-path', program);
  return [...args, ...extra];
}

/** The Playwright plugin's servers, started as a browser of this run's own; others unchanged. */
export function ownPluginBrowser(servers: Record<string, McpServerConfig>) {
  return Object.fromEntries(
    Object.entries(servers).map(([key, server]) => [
      key,
      key.startsWith(`plugin_${BROWSER_PLUGIN}_`) && 'command' in server
        ? { ...server, args: ownBrowserArgs(server.args ?? []) }
        : server,
    ]),
  );
}

/** What `npx` needs to reach the registry from behind a proxy; MCP clients pass on very little. */
const networkRefs = () =>
  Object.fromEntries(
    ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS']
      .filter((name) => process.env[name])
      .map((name) => [name, name]),
  );
const browserServer = (cwd: string): RunMcpServer => ({
  name: BROWSER_SERVER,
  transport: 'stdio',
  command: 'npx',
  // The same program the Playwright plugin starts.
  args: ownBrowserArgs(['-y', '@playwright/mcp@latest']),
  url: null,
  envRefs: networkRefs(),
  headerRefs: {},
  bearerTokenRef: null,
  tools: null,
  cwd,
  askEachCall: true,
});

type Parts = Pick<RunInput, 'browser' | 'plugins' | 'mcpServers'>;
/**
 * #285: gives the run its browser: Claude agents through the Playwright plugin, the others through
 * the same program as an MCP server. A run that cannot have one goes on without it, and `missing`
 * says why. `folder` is the run's own; a run without one (OpenRouter) gets an empty one, so that
 * Playwright never works in the runner's folder.
 */
export async function openBrowser(
  input: Pick<RunInput, 'provider' | 'browser'>,
  parts: Pick<Parts, 'plugins' | 'mcpServers'>,
  folder: string | undefined,
  report: () => Promise<BrowserReport> = browserReport,
): Promise<Parts & { missing?: string; close: () => Promise<void> }> {
  const close = async () => {};
  if (!input.browser) return { ...parts, browser: null, close };
  const without = (why: string) => ({
    ...parts,
    plugins: parts.plugins?.filter((p) => p.name !== BROWSER_PLUGIN),
    browser: null,
    missing: redact(`This run has no browser: ${why}`),
    close,
  });
  const { ready, install } = await report();
  if (!ready) return without(`Chrome is not installed on the runner machine. Run: ${install}`);
  if (input.provider === 'claude')
    return parts.plugins?.some((p) => p.name === BROWSER_PLUGIN)
      ? { ...parts, browser: input.browser, close }
      : without('the Playwright plugin is not installed on the runner machine');
  if (parts.mcpServers?.some((s) => s.name === BROWSER_SERVER))
    return without(`one of the agent's MCP servers is already called "${BROWSER_SERVER}"`);
  const own = folder ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-browser-')));
  return {
    ...parts,
    mcpServers: [...(parts.mcpServers ?? []), browserServer(own)],
    browser: input.browser,
    close: folder ? close : () => fs.rm(own, { recursive: true, force: true }),
  };
}
