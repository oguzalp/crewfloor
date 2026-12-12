import { beforeAll, afterAll, afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CodexRPC, codexAdapter } from '../apps/runner/src/codex';
import { codexMcpLaunch } from '../apps/runner/src/codex-mcp';
import type { RunMcpServer } from '../packages/shared/src/index';
import { runnerConfig } from '../apps/runner/src/config';
const original = runnerConfig.codex;
beforeAll(async () => {
  runnerConfig.codex = fileURLToPath(new URL('./fixtures/codex-protocol.mjs', import.meta.url));
  await fs.chmod(runnerConfig.codex, 0o755);
});
afterAll(() => {
  runnerConfig.codex = original;
});
const input = (prompt: string) => ({
  id: 'fixture',
  projectId: 'fixture',
  provider: 'codex' as const,
  prompt,
  model: '',
  baseRef: 'HEAD',
  path: path.resolve('tests'),
  skillIds: [],
  skills: [],
});
describe('Codex stdio protocol fixtures', () => {
  it('survives EPIPE on the app-server stdin (#50)', () => {
    const rpc = new CodexRPC();
    const epipe = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
    expect(() => rpc.child.stdin.emit('error', epipe)).not.toThrow();
    rpc.close();
  });
  it('waits for its own root turn, not a subagent completion', async () => {
    const messages: string[] = [];
    await codexAdapter.run(input('success'), {
      signal: new AbortController().signal,
      approve: async () => false,
      emit: async (type, data) => {
        if (type === 'message') messages.push(String(data.text));
      },
    });
    expect(messages).toEqual(['Fixture response']);
  });
  it('tags usage with its thread and the root thread with the run model', async () => {
    const usage: Record<string, unknown>[] = [];
    await codexAdapter.run(
      { ...input('success'), model: 'gpt-6.2-sol' },
      {
        signal: new AbortController().signal,
        approve: async () => false,
        emit: async (type, data) => {
          if (type === 'usage') usage.push(data);
        },
      },
    );
    expect(usage.map((x) => [x.threadId, x.model])).toEqual([
      ['root', 'gpt-6.2-sol'],
      ['child', undefined],
      ['root', 'gpt-6.2-sol'],
    ]);
    expect(usage[2].total).toMatchObject({ inputTokens: 300, cachedInputTokens: 140 });
  });
  it.each([true, false])('returns the chosen command approval: %s', async (allow) => {
    const approve = vi.fn(async () => allow);
    const messages: string[] = [];
    await codexAdapter.run(input('approval'), {
      signal: new AbortController().signal,
      approve,
      emit: async (type, data) => {
        if (type === 'message') messages.push(String(data.text));
      },
    });
    expect(approve).toHaveBeenCalledOnce();
    expect(messages).toEqual([allow ? 'accept' : 'decline']);
  });
  it('interrupts an active turn on cancellation', async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 150);
    try {
      await expect(
        codexAdapter.run(input('cancel'), {
          signal: controller.signal,
          approve: async () => false,
          emit: async () => {},
        }),
      ).rejects.toThrow('interrupted');
      expect(controller.signal.aborted).toBe(true);
    } finally {
      clearTimeout(timer);
    }
  });
  it.each(['interrupted', 'failed', 'unknown'])(
    'rejects a %s turn as unsuccessful',
    async (status) => {
      await expect(
        codexAdapter.run(input(status), {
          signal: new AbortController().signal,
          approve: async () => false,
          emit: async () => {},
        }),
      ).rejects.toThrow();
    },
  );
});

describe('Codex MCP grants (protocol fixture, no provider calls)', () => {
  const docs: RunMcpServer = {
    name: 'docs',
    transport: 'stdio',
    command: 'docs-mcp',
    args: ['--stdio', 'a "quoted" arg'],
    url: null,
    envRefs: { DOCS_TOKEN: 'CREWFLOOR_CODEX_DOCS_REF' },
    headerRefs: {},
    bearerTokenRef: null,
    tools: ['search'],
  };
  const wiki: RunMcpServer = {
    ...docs,
    name: 'wiki',
    transport: 'http',
    command: null,
    args: [],
    url: 'https://wiki.example/mcp',
    envRefs: {},
    headerRefs: { 'X-Api-Key': 'CREWFLOOR_CODEX_WIKI_REF' },
    bearerTokenRef: 'CREWFLOOR_CODEX_WIKI_REF',
    tools: null,
  };
  let home: string;
  let logFile: string;
  const status = (data: unknown[]) =>
    vi.stubEnv('FIXTURE_MCP_STATUS', JSON.stringify({ data, nextCursor: null }));
  const logged = async () =>
    (await fs.readFile(logFile, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  const run = () =>
    codexAdapter.run(
      { ...input('success'), mcpServers: [docs, wiki] },
      { signal: new AbortController().signal, approve: async () => false, emit: async () => {} },
    );
  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-codex-mcp-'));
    logFile = path.join(home, 'log.jsonl');
    await fs.writeFile(
      path.join(home, 'config.toml'),
      '[mcp_servers.other]\ncommand = "other-mcp"\n[mcp_servers.docs]\ncommand = "old"\n[mcp_servers."odd.name"]\ncommand = "x"\n',
    );
    vi.stubEnv('CODEX_HOME', home);
    vi.stubEnv('FIXTURE_LOG', logFile);
    vi.stubEnv('CREWFLOOR_CODEX_DOCS_REF', 'codex-docs-secret');
    vi.stubEnv('CREWFLOOR_CODEX_WIKI_REF', 'codex-wiki-secret');
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await fs.rm(home, { recursive: true, force: true });
  });

  it('enables granted servers, limits their tools and switches off the rest', async () => {
    const { args, env } = await codexMcpLaunch([docs, wiki]);
    const overrides = args.filter((_, i) => i % 2 === 1);
    expect(args.filter((_, i) => i % 2 === 0).every((x) => x === '-c')).toBe(true);
    expect(overrides).toEqual([
      'mcp_servers.docs.enabled=true',
      'mcp_servers.docs.command="docs-mcp"',
      'mcp_servers.docs.args=["--stdio","a \\"quoted\\" arg"]',
      'mcp_servers.docs.env_vars=["DOCS_TOKEN"]',
      'mcp_servers.docs.enabled_tools=["search"]',
      'mcp_servers.wiki.enabled=true',
      'mcp_servers.wiki.url="https://wiki.example/mcp"',
      'mcp_servers.wiki.bearer_token_env_var="CREWFLOOR_CODEX_WIKI_REF"',
      'mcp_servers.wiki.env_http_headers={"X-Api-Key"="CREWFLOOR_CODEX_WIKI_REF"}',
      'mcp_servers.other.enabled=false',
    ]);
    expect(args.join(' ')).not.toContain('secret');
    expect(env.DOCS_TOKEN).toBe('codex-docs-secret');
  });

  it('passes the overrides to app-server and checks the thread before turn/start', async () => {
    status([
      { name: 'docs', runtimeStatus: 'connected', tools: { search: {} } },
      { name: 'wiki', runtimeStatus: 'connected', tools: { read: {}, write: {} } },
      { name: 'other', runtimeStatus: 'disabled', tools: {} },
    ]);
    await run();
    const [start, ...calls] = await logged();
    expect(start.argv.slice(-2)).toEqual(['app-server', '--stdio']);
    expect(start.argv).toContain('mcp_servers.other.enabled=false');
    expect(start.docsToken).toBe('codex-docs-secret');
    const methods = calls.map((x) => x.method);
    expect(methods.indexOf('mcpServerStatus/list')).toBeLessThan(methods.indexOf('turn/start'));
    expect(calls.find((x) => x.method === 'mcpServerStatus/list').params).toEqual({
      threadId: 'root',
    });
  });

  it.each([
    [
      'an ungranted server',
      [{ name: 'project-server', runtimeStatus: 'connected', tools: {} }],
      'Codex loaded MCP server "project-server", which is not granted to this agent',
    ],
    [
      'an ungranted tool',
      [{ name: 'docs', runtimeStatus: 'connected', tools: { search: {}, delete: {} } }],
      'MCP server "docs" exposes tools not granted to this agent: delete',
    ],
  ])('fails before turn/start on %s', async (_label, data, message) => {
    status(data);
    await expect(run()).rejects.toThrow(message);
    expect((await logged()).map((x) => x.method)).not.toContain('turn/start');
  });

  it('fails before spawning Codex when an MCP env ref is missing', async () => {
    vi.stubEnv('CREWFLOOR_CODEX_DOCS_REF', '');
    await expect(run()).rejects.toThrow(
      'MCP server "docs" needs CREWFLOOR_CODEX_DOCS_REF, which is not set on this host',
    );
    await expect(fs.access(logFile)).rejects.toThrow();
  });

  it('refuses an MCP env name that would overwrite a different host value', async () => {
    vi.stubEnv('DOCS_TOKEN', 'host-value');
    await expect(run()).rejects.toThrow('sets DOCS_TOKEN, which already has another value');
  });

  it('leaves Codex config alone for launches without an agent', async () => {
    await codexAdapter.run(input('success'), {
      signal: new AbortController().signal,
      approve: async () => false,
      emit: async () => {},
    });
    const [start, ...calls] = await logged();
    expect(start.argv).toEqual(['app-server', '--stdio']);
    expect(calls.map((x) => x.method)).not.toContain('mcpServerStatus/list');
  });
});
