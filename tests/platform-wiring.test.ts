import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Options } from '@anthropic-ai/claude-agent-sdk';
import { createClaudeCliAdapter } from '../apps/runner/src/claude';
import { createClaudeSdkAdapter, type QueryFn } from '../apps/runner/src/claude-sdk';
import { codexAdapter } from '../apps/runner/src/codex';
import { runnerConfig } from '../apps/runner/src/config';
import { createOpenRouterAdapter } from '../apps/runner/src/openrouter';
import type { AdapterContext, RunInput } from '../packages/shared/src/index';

// Every value starting `leak-check-` must never reach a provider's env or argv.
const RUNNER_TOKEN = 'leak-check-runner-token-0123456789';
const RUN_TOKEN = 'leak-check-run-token-0123456789';
const RUN = '22222222-2222-4222-8222-222222222222';
const base = {
  id: RUN,
  projectId: 'fixture',
  prompt: 'Fixture only',
  model: '',
  baseRef: 'HEAD',
  path: path.resolve('tests'),
  skillIds: [],
  skills: [],
  platformToken: RUN_TOKEN,
};
const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const original = { ...runnerConfig };
const platformEnv = {
  CREWFLOOR_API_URL: expect.any(String),
  CREWFLOOR_RUN_ID: RUN,
  CREWFLOOR_RUN_TOKEN: RUN_TOKEN,
  CREWFLOOR_RUN_FOLDER: expect.any(String),
  CREWFLOOR_TOOLS_DIR: runnerConfig.tools,
  CREWFLOOR_PRIVATE_FILES: expect.any(String),
};
const leaks = (env: NodeJS.ProcessEnv, args: string[] = []) =>
  [...Object.values(env), ...args].filter((v) => v?.includes('leak-check-'));

function context() {
  const events: { type: string; data: any }[] = [];
  const ctx: AdapterContext = {
    signal: new AbortController().signal,
    approve: vi.fn(async () => true),
    emit: async (type, data) => void events.push({ type, data }),
  };
  return { ctx, events };
}

// A local API standing in for the platform routes; the handoff reply is set per test.
let api: Server;
let handoffStatus = 200;
const posted: string[] = [];
beforeAll(async () => {
  api = createServer((req, res) => {
    posted.push(req.url ?? '');
    const ok = !req.url?.endsWith('/handoff') || handoffStatus === 200;
    res.statusCode = ok ? 200 : handoffStatus;
    res.setHeader('content-type', 'application/json');
    res.end(ok ? '{"ok":true}' : '{"error":"This run already handed off"}');
  });
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  runnerConfig.api = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  runnerConfig.token = RUNNER_TOKEN;
  runnerConfig.state = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-platform-'));
  runnerConfig.claude = fixture('claude-cli.mjs');
  runnerConfig.codex = fixture('codex-protocol.mjs');
});
afterAll(async () => {
  api.close();
  await fs.rm(runnerConfig.state, { recursive: true, force: true });
  Object.assign(runnerConfig, original);
});
beforeEach(() => {
  vi.stubEnv('RUNNER_TOKEN', RUNNER_TOKEN);
  posted.length = 0;
  handoffStatus = 200;
});
afterEach(() => vi.unstubAllEnvs());

describe('platform server attached to every run, tokens kept from the provider', () => {
  it('Claude SDK: server env carries the tokens, the provider env does not', async () => {
    vi.stubEnv('CREWFLOOR_PLATFORM_SDK_KEY', 'sk-ant-platform-test-0123456789');
    const calls: Options[] = [];
    const query = (({ options }) => {
      calls.push(options);
      return Object.assign(
        (async function* () {
          yield { type: 'result', is_error: false, usage: {} };
        })(),
        { interrupt: async () => {} },
      );
    }) as QueryFn;
    const connection = {
      name: 'Key',
      kind: 'anthropic_key' as const,
      credentialRef: 'CREWFLOOR_PLATFORM_SDK_KEY',
      baseUrl: null,
    };
    const { ctx } = context();
    await createClaudeSdkAdapter(query).run(
      { ...base, provider: 'claude', connection, mcpServers: [] },
      ctx,
    );
    const options = calls[0];
    expect(leaks(options.env!)).toEqual([]);
    expect(options.mcpServers!.crewfloor).toMatchObject({ type: 'stdio', env: platformEnv });
    expect(options.allowedTools).toEqual(['mcp__crewfloor']);
    const gate = options.hooks!.PreToolUse![0].hooks[0];
    const signal = new AbortController().signal;
    expect(await gate({ tool_name: 'mcp__crewfloor__handoff' } as any, 't', { signal })).toEqual(
      {},
    );
  });

  it('Claude CLI: tokens only in the 0600 config file, never in env or argv', async () => {
    const seen: { args: string[]; env?: NodeJS.ProcessEnv; config?: any; file?: string } = {
      args: [],
    };
    const adapter = createClaudeCliAdapter((command, args, options) => {
      seen.args = args;
      seen.env = options.env;
      seen.file = args[args.indexOf('--mcp-config') + 1];
      seen.config = JSON.parse(readFileSync(seen.file, 'utf8'));
      return spawn(command, args, options);
    });
    await adapter.run({ ...base, provider: 'claude' }, context().ctx);
    expect(leaks(seen.env!, seen.args)).toEqual([]);
    expect(seen.config.mcpServers.crewfloor.env).toEqual(platformEnv);
    expect(seen.args).toEqual(expect.arrayContaining(['--allowedTools', 'mcp__crewfloor']));
    // A launch without an agent keeps the user's own MCP servers.
    expect(seen.args).not.toContain('--strict-mcp-config');
    await expect(fs.access(seen.file!)).rejects.toThrow();
  });

  it('Codex: the server goes in the thread config over stdin, not env or argv', async () => {
    const log = path.join(runnerConfig.state, 'codex.jsonl');
    vi.stubEnv('FIXTURE_LOG', log);
    vi.stubEnv('CODEX_HOME', runnerConfig.state);
    await codexAdapter.run({ ...base, provider: 'codex', mcpServers: [] }, context().ctx);
    const entries = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(entries[0].leaked).toEqual([]);
    expect(entries[0].argv.join(' ')).not.toContain('leak-check-');
    const start = entries.find((e) => e.method === 'thread/start');
    expect(start.params.config['mcp_servers.crewfloor']).toMatchObject({
      env: platformEnv,
      default_tools_approval_mode: 'approve',
    });
  });
});

describe('OpenRouter loop with the platform server', () => {
  const handoffCall = {
    model: 'm',
    choices: [
      {
        finish_reason: 'tool_calls',
        message: {
          content: null,
          tool_calls: [
            {
              id: 'c1',
              type: 'function',
              function: { name: 'mcp__crewfloor__handoff', arguments: '{"summary":"Done"}' },
            },
          ],
        },
      },
    ],
  };
  const run = async (replies: unknown[]) => {
    vi.stubEnv('CREWFLOOR_PLATFORM_OR_KEY', 'sk-or-v1-platform-0123456789');
    const request = vi.fn(async () => new Response(JSON.stringify(replies.shift())));
    const { ctx, events } = context();
    const input: RunInput = {
      ...base,
      provider: 'openrouter',
      model: 'm',
      connection: {
        name: 'Router',
        kind: 'openrouter_key',
        credentialRef: 'CREWFLOOR_PLATFORM_OR_KEY',
        baseUrl: null,
      },
    };
    await createOpenRouterAdapter(request as unknown as typeof fetch).run(input, ctx);
    return { request, ctx, events };
  };

  it('ends the run after the turn that handed off, without an approval', async () => {
    const { request, ctx } = await run([handoffCall]);
    expect(request).toHaveBeenCalledOnce();
    expect(ctx.approve).not.toHaveBeenCalled();
    expect(posted).toEqual([`/api/v1/runner/runs/${RUN}/platform/handoff`]);
  });

  it('feeds a refused hand-off back and keeps going', async () => {
    handoffStatus = 409;
    const done = { model: 'm', choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] };
    const { request, events } = await run([handoffCall, done]);
    expect(request).toHaveBeenCalledTimes(2);
    expect(events.find((e) => e.data.phase === 'completed')?.data).toMatchObject({
      result: 'Error: This run already handed off',
      isError: true,
    });
  });
});
