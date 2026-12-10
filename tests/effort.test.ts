import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Options } from '@anthropic-ai/claude-agent-sdk';
import { createClaudeCliAdapter } from '../apps/runner/src/claude';
import { createClaudeSdkAdapter, type QueryFn } from '../apps/runner/src/claude-sdk';
import { codexAdapter } from '../apps/runner/src/codex';
import { runnerConfig } from '../apps/runner/src/config';
import { createOpenRouterAdapter } from '../apps/runner/src/openrouter';
import { effortAllowed, type AdapterContext, type RunInput } from '../packages/shared/src/index';

const levels = ['low', 'medium', 'high', null] as const;
const base: RunInput = {
  id: 'fixture',
  projectId: 'fixture',
  provider: 'claude',
  prompt: 'Fixture only',
  model: '',
  baseRef: 'HEAD',
  path: '/tmp/fixture',
  skillIds: [],
  skills: [],
};
const original = { claude: runnerConfig.claude, codex: runnerConfig.codex };
beforeAll(async () => {
  runnerConfig.claude = fileURLToPath(new URL('./fixtures/claude-cli.mjs', import.meta.url));
  runnerConfig.codex = fileURLToPath(new URL('./fixtures/codex-protocol.mjs', import.meta.url));
  await fs.chmod(runnerConfig.claude, 0o755);
  await fs.chmod(runnerConfig.codex, 0o755);
  await fs.mkdir(base.path, { recursive: true });
});
afterAll(() => Object.assign(runnerConfig, original));
afterEach(() => vi.unstubAllEnvs());

function context() {
  const events: { type: string; data: any }[] = [];
  const ctx: AdapterContext = {
    signal: new AbortController().signal,
    approve: async () => true,
    emit: async (type, data) => {
      events.push({ type, data });
    },
  };
  const rootEffort = () => events.find((e) => e.type === 'session' && e.data.root)?.data.effort;
  return { ctx, rootEffort };
}

describe('effort validation per runtime', () => {
  it('accepts only the catalog levels', () => {
    expect(effortAllowed('claude', 'max')).toBe(true);
    expect(effortAllowed('claude', 'ultra')).toBe(false);
    expect(effortAllowed('codex', 'ultra')).toBe(true);
    expect(['low', 'medium', 'high'].every((x) => effortAllowed('openrouter', x))).toBe(true);
    expect(effortAllowed('openrouter', 'xhigh')).toBe(false);
  });
});

describe('effort reaches each provider (no provider calls)', () => {
  it.each(levels)('Claude CLI passes --effort for %s', async (effort) => {
    let args: string[] = [];
    const adapter = createClaudeCliAdapter((command, argv, options) => {
      args = argv;
      return spawn(command, argv, options);
    });
    const { ctx, rootEffort } = context();
    await adapter.run({ ...base, effort }, ctx);
    if (effort) expect(args[args.indexOf('--effort') + 1]).toBe(effort);
    else expect(args).not.toContain('--effort');
    expect(rootEffort()).toEqual({ requested: effort, applied: effort });
  });

  it.each(levels)('Claude Agent SDK sets Options.effort for %s', async (effort) => {
    vi.stubEnv('CREWFLOOR_EFFORT_KEY', 'sk-ant-fixture');
    const calls: Options[] = [];
    const query = (({ options }) => {
      calls.push(options);
      return Object.assign(
        (async function* () {
          yield { type: 'system', subtype: 'init', session_id: 'root', uuid: 'init' };
          yield { type: 'result', usage: {}, is_error: false };
        })(),
        { interrupt: async () => undefined },
      );
    }) as QueryFn;
    const connection = {
      name: 'Key',
      kind: 'anthropic_key' as const,
      credentialRef: 'CREWFLOOR_EFFORT_KEY',
      baseUrl: null,
    };
    const { ctx, rootEffort } = context();
    await createClaudeSdkAdapter(query).run({ ...base, effort, connection }, ctx);
    expect(calls[0].effort).toBe(effort ?? undefined);
    expect(rootEffort()).toEqual({ requested: effort, applied: effort });
  });

  it('reports the level a Claude init frame says it applied after a downgrade', async () => {
    vi.stubEnv('CREWFLOOR_EFFORT_KEY', 'sk-ant-fixture');
    const query = (() =>
      Object.assign(
        (async function* () {
          yield { type: 'system', subtype: 'init', session_id: 'root', effort: 'medium' };
          yield { type: 'result', usage: {}, is_error: false };
        })(),
        { interrupt: async () => undefined },
      )) as unknown as QueryFn;
    const connection = {
      name: 'Key',
      kind: 'anthropic_key' as const,
      credentialRef: 'CREWFLOOR_EFFORT_KEY',
      baseUrl: null,
    };
    const { ctx, rootEffort } = context();
    await createClaudeSdkAdapter(query).run({ ...base, effort: 'high', connection }, ctx);
    expect(rootEffort()).toEqual({ requested: 'high', applied: 'medium' });
  });

  it.each(levels)('Codex sends effort on turn/start for %s', async (effort) => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-codex-effort-'));
    const log = path.join(home, 'log.jsonl');
    vi.stubEnv('FIXTURE_LOG', log);
    const { ctx, rootEffort } = context();
    await codexAdapter.run(
      { ...base, provider: 'codex', path: path.resolve('tests'), effort },
      ctx,
    );
    const calls = (await fs.readFile(log, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const turn = calls.find((x) => x.method === 'turn/start').params;
    expect(turn.effort).toBe(effort ?? undefined);
    expect(rootEffort()).toEqual({ requested: effort, applied: effort });
    await fs.rm(home, { recursive: true, force: true });
  });
});

describe('OpenRouter effort', () => {
  const connection = {
    name: 'Router',
    kind: 'openrouter_key' as const,
    credentialRef: 'CREWFLOOR_OR_EFFORT_KEY',
    baseUrl: null,
  };
  const reply = {
    model: 'm',
    choices: [{ finish_reason: 'stop', message: { content: 'ok' } }],
    usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0 },
  };
  function fakeFetch() {
    const bodies: any[] = [];
    const urls: string[] = [];
    const request = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      urls.push(String(url));
      if (String(url).endsWith('/v1/models'))
        return new Response(
          JSON.stringify({
            data: [
              { id: 'think/model', supported_parameters: ['tools', 'reasoning'] },
              { id: 'plain/model', supported_parameters: ['tools'] },
            ],
          }),
        );
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify(reply));
    });
    return { request: request as unknown as typeof fetch, bodies, urls };
  }
  const run = (model: string, effort: string | null) => ({
    ...base,
    provider: 'openrouter' as const,
    model,
    effort,
    connection,
  });

  it.each(['low', 'medium', 'high'])(
    'sends reasoning.effort %s to a reasoning model',
    async (effort) => {
      vi.stubEnv('CREWFLOOR_OR_EFFORT_KEY', 'sk-or-fixture');
      const { request, bodies } = fakeFetch();
      const { ctx, rootEffort } = context();
      await createOpenRouterAdapter(request).run(run('think/model', effort), ctx);
      expect(bodies[0].reasoning).toEqual({ effort });
      expect(rootEffort()).toEqual({ requested: effort, applied: effort });
    },
  );

  it('omits reasoning for a model without it and reports applied null', async () => {
    vi.stubEnv('CREWFLOOR_OR_EFFORT_KEY', 'sk-or-fixture');
    const { request, bodies } = fakeFetch();
    const { ctx, rootEffort } = context();
    await createOpenRouterAdapter(request).run(run('plain/model', 'high'), ctx);
    expect(bodies[0].reasoning).toBeUndefined();
    expect(rootEffort()).toEqual({ requested: 'high', applied: null });
  });

  it('skips the model lookup without a level and caches it across runs', async () => {
    vi.stubEnv('CREWFLOOR_OR_EFFORT_KEY', 'sk-or-fixture');
    const { request, bodies, urls } = fakeFetch();
    const adapter = createOpenRouterAdapter(request);
    await adapter.run(run('think/model', null), context().ctx);
    expect(urls.some((u) => u.endsWith('/v1/models'))).toBe(false);
    expect(bodies[0].reasoning).toBeUndefined();
    await adapter.run(run('think/model', 'low'), context().ctx);
    await adapter.run(run('think/model', 'high'), context().ctx);
    expect(urls.filter((u) => u.endsWith('/v1/models'))).toEqual([
      'https://openrouter.ai/api/v1/models',
    ]);
  });
});
