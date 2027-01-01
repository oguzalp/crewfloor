import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserReport, openBrowser, ownPluginBrowser } from '../apps/runner/src/browser';
import { preToolUse } from '../apps/runner/src/claude-hooks';
import { agentMcpServers } from '../apps/runner/src/claude-sdk';
import { codexToolRequest } from '../apps/runner/src/codex';
import { codexMcpLaunch } from '../apps/runner/src/codex-mcp';
import { connectTools, runToolCall } from '../apps/runner/src/openrouter-tools';
import { mcpServerEnvironment } from '../apps/runner/src/config';
import { withPermissions } from '../apps/runner/src/permissions';
import {
  agentFieldsSchema,
  browserCallAllowed,
  requestPreview,
  type AdapterContext,
  type Permissions,
} from '../packages/shared/src/index';

const install = 'npx playwright install chrome';
const there = async () => ({ ready: true, install });
const gone = async () => ({ ready: false, install });
const browser = { withoutAsking: true };
const mcp = (tool: string, input: object = {}) => ({ toolName: `mcp__browser__${tool}`, input });
const permissions = (over: Partial<Permissions> = {}): Permissions => ({
  read: 'allow',
  write: 'deny',
  bash: 'ask',
  push: 'deny',
  merge: 'deny',
  external: 'ask',
  ...over,
});
const granted = (name: string) => ({
  name,
  transport: 'stdio' as const,
  command: 'x',
  args: [],
  url: null,
  envRefs: {},
  headerRefs: {},
  bearerTokenRef: null,
  tools: null,
});

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-browser-test-'));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

describe('what the browser may do without asking (#285)', () => {
  it('covers looking and clicking, never free code, uploads or an unknown tool', () => {
    for (const tool of ['browser_navigate', 'browser_click', 'browser_take_screenshot'])
      expect(browserCallAllowed(browser, mcp(tool), false)).toBe(true);
    for (const tool of [
      'browser_evaluate',
      'browser_run_code_unsafe',
      'browser_file_upload',
      'browser_drop',
      'browser_new_thing',
    ])
      expect(browserCallAllowed(browser, mcp(tool), true)).toBe(false);
  });
  it('knows the plugin by its own name only, and is off without the switch', () => {
    const call = (server: string) => ({ toolName: `mcp__${server}__browser_click` });
    expect(browserCallAllowed(browser, call('plugin_playwright_playwright'), false)).toBe(true);
    expect(browserCallAllowed(browser, call('plugin_other_playwright'), false)).toBe(false);
    expect(browserCallAllowed(browser, call('shop'), false)).toBe(false);
    expect(browserCallAllowed({ withoutAsking: false }, mcp('browser_click'), true)).toBe(false);
    expect(browserCallAllowed(null, mcp('browser_click'), true)).toBe(false);
  });
  it("lets an agent that may not write save files in Playwright's own folder only", () => {
    const shot = (filename: string) => mcp('browser_take_screenshot', { filename });
    for (const file of ['.playwright-mcp/a.png', './.playwright-mcp/a.png'])
      expect(browserCallAllowed(browser, shot(file), false)).toBe(true);
    for (const file of ['README.md', '.playwright-mcp/../README.md', '/etc/x', '.playwright-mcp'])
      expect(browserCallAllowed(browser, shot(file), false)).toBe(false);
    expect(browserCallAllowed(browser, shot('README.md'), true)).toBe(true);
  });
  it('reads an OpenCode request, whose input is missing', () => {
    const ask = (title: string, kind = 'other') => ({
      method: 'session/request_permission',
      kind,
      title,
      input: {},
    });
    expect(browserCallAllowed(browser, ask('browser_browser_click'), false)).toBe(true);
    expect(browserCallAllowed(browser, ask('browser_browser_click', 'execute'), false)).toBe(false);
    expect(browserCallAllowed(browser, ask('browser_browser_evaluate'), true)).toBe(false);
    // It may hold a file name nobody sees, so it needs an agent that may write.
    expect(browserCallAllowed(browser, ask('browser_browser_take_screenshot'), false)).toBe(false);
    expect(browserCallAllowed(browser, ask('browser_browser_take_screenshot'), true)).toBe(true);
  });
  it('answers before the permissions do, for Claude and for the other runtimes', async () => {
    const approve = vi.fn(async () => false);
    const context = {
      signal: new AbortController().signal,
      emit: async () => {},
      approve,
    } satisfies AdapterContext;
    const input = { permissions: permissions({ external: 'deny' }), browser };
    const hook = (tool: string) =>
      preToolUse(
        input,
        context,
        { tool_name: `mcp__plugin_playwright_playwright__${tool}` },
        () => true,
      );
    expect(await hook('browser_click')).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'allow' },
    });
    expect(await hook('browser_evaluate')).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' },
    });
    const gated = withPermissions(permissions(), context, null, browser);
    expect(await gated.approve(mcp('browser_click'))).toBe(true);
    expect(approve).not.toHaveBeenCalled();
    expect(await gated.approve(mcp('browser_evaluate'))).toBe(false);
    expect(approve).toHaveBeenCalledOnce();
  });
  it('shows on the approval card what a tool is asked to do', () => {
    const code = mcp('browser_evaluate', { function: '() => document.title', n: 1 });
    expect(requestPreview(code).body).toBe('function: () => document.title\nn: 1');
  });
  it('leaves agents without a browser unless they are given one', () => {
    const agent = agentFieldsSchema.parse({ name: 'A', runtime: 'claude' });
    expect(agent.browser).toEqual({ mode: 'off', withoutAsking: true, proof: false });
  });
});

describe('the browser of a run (#285)', () => {
  beforeEach(() => void vi.stubEnv('PLAYWRIGHT_MCP_EXECUTABLE_PATH', ''));
  const plugins = [{ name: 'playwright', path: '/p', version: '1' }];
  it('starts the plugin without a window or a saved profile, and nothing else', () => {
    const own = ownPluginBrowser({
      plugin_playwright_playwright: { command: 'npx', args: ['@playwright/mcp@latest'] },
      other: { command: 'npx', args: ['x'] },
    });
    expect(own.plugin_playwright_playwright).toEqual({
      command: 'npx',
      args: ['@playwright/mcp@latest', '--headless', '--isolated'],
    });
    expect(own.other).toEqual({ command: 'npx', args: ['x'] });
  });
  it("changes the plugin's server only for an agent with a browser", async () => {
    await fs.writeFile(
      path.join(dir, '.mcp.json'),
      JSON.stringify({ playwright: { command: 'npx', args: ['@playwright/mcp@latest'] } }),
    );
    const context = { emit: async () => {} } as unknown as AdapterContext;
    const run = { plugins: [{ name: 'playwright', path: dir, version: '1' }] };
    const args = async (input: object) =>
      (await agentMcpServers({ ...run, ...input } as never, context, []))
        .plugin_playwright_playwright;
    expect(await args({ browser })).toMatchObject({ args: expect.arrayContaining(['--isolated']) });
    expect(await args({})).toMatchObject({ args: ['@playwright/mcp@latest'] });
  });
  it('gives Claude the plugin and the others the same program as an MCP server', async () => {
    const claude = await openBrowser({ provider: 'claude', browser }, { plugins }, dir, there);
    expect(claude).toMatchObject({ plugins, browser });
    expect(claude.mcpServers).toBeUndefined();
    const codex = await openBrowser(
      { provider: 'codex', browser },
      { plugins: [], mcpServers: [granted('docs')] },
      dir,
      there,
    );
    expect(codex.mcpServers?.map((s) => s.name)).toEqual(['docs', 'browser']);
    expect(codex.mcpServers?.[1]).toMatchObject({
      command: 'npx',
      args: ['-y', '@playwright/mcp@latest', '--headless', '--isolated'],
      cwd: dir,
      askEachCall: true,
    });
  });
  it('goes on without a browser and names what is missing', async () => {
    const claude = { provider: 'claude' as const, browser };
    const noChrome = await openBrowser(claude, { plugins }, dir, gone);
    expect(noChrome).toMatchObject({ browser: null, plugins: [] });
    expect(noChrome.missing).toContain(install);
    const noPlugin = await openBrowser(claude, { plugins: [] }, dir, there);
    expect(noPlugin.missing).toContain('Playwright plugin is not installed');
    const clash = await openBrowser(
      { provider: 'codex', browser },
      { mcpServers: [granted('browser')] },
      dir,
      there,
    );
    expect(clash).toMatchObject({ browser: null, mcpServers: [granted('browser')] });
    expect(clash.missing).toContain('already called "browser"');
    const off = await openBrowser({ provider: 'codex' }, { mcpServers: [] }, dir, gone);
    expect(off).toMatchObject({ browser: null, mcpServers: [] });
    expect(off.missing).toBeUndefined();
  });
  it('gives a run without a folder an empty one and removes it', async () => {
    const run = await openBrowser({ provider: 'openrouter', browser }, {}, undefined, there);
    const folder = run.mcpServers![0].cwd!;
    expect(await fs.readdir(folder)).toEqual([]);
    await run.close();
    await expect(fs.stat(folder)).rejects.toThrow('ENOENT');
  });
  it('finds a browser program, or says how to install one', async () => {
    const program = path.join(dir, 'chrome');
    expect(await browserReport([program])).toEqual({ ready: false, install });
    await fs.writeFile(program, '', { mode: 0o755 });
    expect(await browserReport([program])).toEqual({ ready: true, install });
    vi.stubEnv('PLAYWRIGHT_MCP_EXECUTABLE_PATH', program);
    expect((await browserReport()).ready).toBe(true);
  });
});

describe('Codex and the browser (#285)', () => {
  it('starts it in the run folder and asks Crewfloor before each call', async () => {
    const server = { ...granted('browser'), cwd: '/run', askEachCall: true };
    const { args } = await codexMcpLaunch([server, granted('docs')]);
    expect(args).toContain('mcp_servers.browser.cwd="/run"');
    expect(args).toContain('mcp_servers.browser.default_tools_approval_mode="prompt"');
    expect(args.join(' ')).not.toContain('docs.default_tools_approval_mode');
  });
  it("reads Codex's question about a tool call, and no other elicitation", () => {
    const method = 'mcpServer/elicitation/request';
    const params = {
      serverName: 'browser',
      message: 'Allow the browser MCP server to run tool "browser_click"?',
      _meta: { codex_approval_kind: 'mcp_tool_call', tool_params: { target: 'e1' } },
    };
    expect(codexToolRequest(method, params)).toEqual(mcp('browser_click', { target: 'e1' }));
    expect(codexToolRequest(method, { ...params, _meta: null })).toBeNull();
    expect(codexToolRequest('item/tool/requestUserInput', params)).toBeNull();
  });
});

// Needs Chrome (or PLAYWRIGHT_MCP_EXECUTABLE_PATH) and npx: BROWSER_TEST=1 pnpm vitest run tests/browser.test.ts
describe.runIf(process.env.BROWSER_TEST)('a real browser (#285)', () => {
  it(
    'opens a page in two runs at once without asking, and shows pictures',
    { timeout: 90_000 },
    async () => {
      const page = createServer((_, res) => res.end('<title>Local</title>')).listen(0);
      const url = `http://127.0.0.1:${(page.address() as AddressInfo).port}/`;
      const look = async () => {
        const run = await openBrowser({ provider: 'openrouter', browser }, {}, undefined);
        const emit = vi.fn(async () => {});
        const signal = new AbortController().signal;
        const context = withPermissions(
          permissions(),
          { signal, emit, approve: async () => false },
          null,
          run.browser,
        );
        expect(run.missing).toBeUndefined();
        const tools = await connectTools(mcpServerEnvironment(run.mcpServers), signal);
        const call = (name: string, input: object = {}) =>
          runToolCall(
            {
              id: name,
              function: { name: `mcp__browser__${name}`, arguments: JSON.stringify(input) },
            },
            tools.byFunction,
            context,
          );
        try {
          expect((await call('browser_navigate', { url })).content).toContain('Page Title: Local');
          const { content } = await call('browser_take_screenshot');
          expect((await call('browser_evaluate', { function: '() => 1' })).content).toContain(
            'Denied',
          );
          return { content, emit };
        } finally {
          await tools.close();
          await run.close();
        }
      };
      try {
        for (const { content, emit } of await Promise.all([look(), look()])) {
          // The model reads that there is a picture; the run gets the picture itself.
          expect(content).toContain('[image]');
          expect(emit).toHaveBeenCalledWith(
            'tool',
            expect.objectContaining({ content: [expect.objectContaining({ type: 'image' })] }),
          );
        }
      } finally {
        page.close();
      }
    },
  );
});
