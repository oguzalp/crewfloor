import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BudgetStop } from '../apps/runner/src/claude-events';
import { createOpenRouterAdapter, MAX_TURNS } from '../apps/runner/src/openrouter';
import type { AdapterContext, RunInput, RunMcpServer } from '../packages/shared/src/index';

const SENTINEL = 'sk-or-v1-sentinel-0123456789abcdef';
const fixture = fileURLToPath(new URL('./fixtures/mcp-server.mjs', import.meta.url));
const echoServer = (tools: string[] | null = null): RunMcpServer => ({
  name: 'fixture',
  transport: 'stdio',
  command: process.execPath,
  args: [fixture],
  url: null,
  envRefs: { FIXTURE_TOKEN: 'CREWFLOOR_TEST_MCP_TOKEN' },
  headerRefs: {},
  bearerTokenRef: null,
  tools,
});
const input = (patch: Partial<RunInput> = {}): RunInput => ({
  id: 'fixture',
  projectId: 'fixture',
  provider: 'openrouter',
  prompt: 'Say hello',
  model: 'openai/gpt-test',
  baseRef: 'HEAD',
  path: '/tmp/fixture',
  skillIds: [],
  skills: [{ slug: 'tone', content: 'Be brief.' }],
  instructions: 'You are the sales agent.',
  connection: {
    name: 'Router key',
    kind: 'openrouter_key',
    credentialRef: 'CREWFLOOR_OR_TEST_KEY',
    baseUrl: null,
  },
  ...patch,
});

type Reply = Record<string, unknown> | Response;
const completion = (message: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  model: 'openai/gpt-test',
  choices: [{ finish_reason: message.tool_calls ? 'tool_calls' : 'stop', message }],
  usage: { prompt_tokens: 100, completion_tokens: 10, cost: 0.01 },
  ...extra,
});
const echoCall = (args = '{}', name = 'mcp__fixture__echo') =>
  completion({
    content: null,
    tool_calls: [{ id: 'call-1', type: 'function', function: { name, arguments: args } }],
  });

function fakeFetch(replies: Reply[]) {
  const bodies: any[] = [];
  const request = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    bodies.push({ url, headers: init?.headers, ...JSON.parse(String(init?.body)) });
    const reply = replies.shift() ?? completion({ content: 'done' });
    return reply instanceof Response ? reply : new Response(JSON.stringify(reply));
  });
  return { request: request as unknown as typeof fetch, calls: request, bodies };
}

function context(
  approve: () => Promise<boolean> = async () => true,
  controller = new AbortController(),
) {
  const events: { type: string; data: any }[] = [];
  const ctx: AdapterContext = {
    signal: controller.signal,
    approve: vi.fn(approve),
    emit: async (type, data) => {
      events.push({ type, data });
    },
  };
  return { events, ctx, controller };
}

beforeEach(() => {
  vi.stubEnv('CREWFLOOR_OR_TEST_KEY', SENTINEL);
  vi.stubEnv('CREWFLOOR_TEST_MCP_TOKEN', 'fixture-secret-value');
});
afterEach(() => vi.unstubAllEnvs());

describe('OpenRouter loop', () => {
  it('completes with the system message, key, messages and cumulative usage per model', async () => {
    const { request, bodies } = fakeFetch([completion({ content: 'Hi' })]);
    // Two turns with two models: a tool call on the first so the loop continues.
    const two = fakeFetch([
      { ...echoCall(), model: 'a/one' },
      completion(
        { content: 'Hello' },
        {
          model: 'b/two',
          usage: {
            prompt_tokens: 50,
            completion_tokens: 5,
            prompt_tokens_details: { cached_tokens: 20 },
            cost: 0.02,
          },
        },
      ),
    ]);
    const { events, ctx } = context();
    await createOpenRouterAdapter(request).run(input(), ctx);
    expect(bodies[0].url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(bodies[0].headers.Authorization).toBe(`Bearer ${SENTINEL}`);
    expect(bodies[0].model).toBe('openai/gpt-test');
    expect(bodies[0].tools).toBeUndefined();
    expect(bodies[0].messages[0].content).toBe(
      'You have no file system or shell; use only the tools provided.\n\nYou are the sales agent.\n\n## tone\nBe brief.',
    );
    expect(events.find((e) => e.type === 'message')?.data).toEqual({ text: 'Hi', delta: false });

    const second = context();
    await createOpenRouterAdapter(two.request).run(
      input({ mcpServers: [echoServer()] }),
      second.ctx,
    );
    const usage = second.events.filter((e) => e.type === 'usage').at(-1)!.data;
    expect(usage.modelUsage).toEqual({
      'a/one': {
        inputTokens: 100,
        outputTokens: 10,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
        costUSD: 0.01,
      },
      'b/two': {
        inputTokens: 30,
        outputTokens: 5,
        cacheReadInputTokens: 20,
        cacheCreationInputTokens: 0,
        costUSD: 0.02,
      },
    });
  });

  it('seeds earlier chat turns after the system message and continues (#122)', async () => {
    const { request, bodies } = fakeFetch([completion({ content: '8' })]);
    const history = [
      { role: 'user' as const, content: 'What is 2+2?' },
      { role: 'assistant' as const, content: '4' },
    ];
    const adapter = createOpenRouterAdapter(request);
    expect(adapter.capabilities.continue).toBe(true);
    await adapter.run(input({ prompt: 'Double it', history }), context().ctx);
    expect(bodies[0].messages.slice(1)).toEqual([
      ...history,
      { role: 'user', content: 'Double it' },
    ]);
    expect(bodies[0].messages[0].role).toBe('system');
  });

  it('asks for approval, runs the granted tool and feeds its result back', async () => {
    const { request, bodies } = fakeFetch([echoCall('{"text":"x"}')]);
    const { events, ctx } = context();
    await createOpenRouterAdapter(request).run(input({ mcpServers: [echoServer()] }), ctx);
    expect(bodies[0].tools).toEqual([
      expect.objectContaining({
        type: 'function',
        function: expect.objectContaining({ name: 'mcp__fixture__echo' }),
      }),
    ]);
    expect(ctx.approve).toHaveBeenCalledWith({
      toolName: 'mcp__fixture__echo',
      input: { text: 'x' },
      toolUseId: 'call-1',
    });
    expect(bodies[1].messages.at(-1)).toEqual({
      role: 'tool',
      tool_call_id: 'call-1',
      content: 'ok',
    });
    expect(bodies[1].messages.at(-2)).toMatchObject({
      role: 'assistant',
      tool_calls: [{ id: 'call-1' }],
    });
    expect(events.filter((e) => e.type === 'tool').map((e) => e.data.phase)).toEqual([
      'started',
      'completed',
    ]);
  });

  it('feeds a denial back without calling the tool', async () => {
    const { request, bodies } = fakeFetch([echoCall()]);
    const { events, ctx } = context(async () => false);
    await createOpenRouterAdapter(request).run(input({ mcpServers: [echoServer()] }), ctx);
    expect(bodies[1].messages.at(-1).content).toBe('Denied by the user in Crewfloor');
    expect(events.find((e) => e.data.phase === 'completed')?.data).toMatchObject({ isError: true });
  });

  it('offers only granted tools and refuses a call to an ungranted one', async () => {
    const { request, bodies } = fakeFetch([echoCall()]);
    const { events, ctx } = context();
    await createOpenRouterAdapter(request).run(input({ mcpServers: [echoServer(['other'])] }), ctx);
    expect(bodies[0].tools).toBeUndefined();
    expect(ctx.approve).not.toHaveBeenCalled();
    expect(events).toContainEqual({
      type: 'error',
      data: { message: 'MCP tool not granted: mcp__fixture__echo', toolName: 'mcp__fixture__echo' },
    });
    expect(bodies[1].messages.at(-1).content).toBe('Tool not granted');
  });

  it('feeds invalid JSON arguments back without asking or calling', async () => {
    const { request, bodies } = fakeFetch([echoCall('{not json')]);
    const { ctx } = context();
    await createOpenRouterAdapter(request).run(input({ mcpServers: [echoServer()] }), ctx);
    expect(ctx.approve).not.toHaveBeenCalled();
    expect(bodies[1].messages.at(-1).content).toBe('Arguments are not valid JSON');
  });

  it('fails naming an MCP server that does not start, before any model call', async () => {
    const { request, calls } = fakeFetch([]);
    const broken = { ...echoServer(), command: '/nonexistent/mcp-server' };
    const { ctx } = context();
    await expect(
      createOpenRouterAdapter(request).run(input({ mcpServers: [broken] }), ctx),
    ).rejects.toThrow('MCP server "fixture" did not start');
    expect(calls).not.toHaveBeenCalled();
  });

  it('cancels during a model call without another request', async () => {
    const controller = new AbortController();
    const request = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init!.signal!.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          );
          controller.abort();
        }),
    );
    const { ctx } = context(undefined, controller);
    await expect(
      createOpenRouterAdapter(request as unknown as typeof fetch).run(input(), ctx),
    ).rejects.toThrow('Cancelled');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('cancels while an approval is pending', async () => {
    const controller = new AbortController();
    const { request, calls } = fakeFetch([echoCall()]);
    const { ctx } = context(async () => {
      controller.abort();
      return false;
    }, controller);
    await expect(
      createOpenRouterAdapter(request).run(input({ mcpServers: [echoServer()] }), ctx),
    ).rejects.toThrow('Cancelled');
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'a network error',
      () => Promise.reject(new TypeError(`fetch failed for ${SENTINEL}`)),
      'OpenRouter request failed',
    ],
    [
      'a 402',
      async () =>
        new Response(JSON.stringify({ error: { message: 'Insufficient credits' } }), {
          status: 402,
        }),
      'OpenRouter 402: Insufficient credits',
    ],
    [
      'a malformed body',
      async () => new Response('<html>'),
      'OpenRouter sent an unexpected completion',
    ],
    [
      'finish_reason length',
      async () =>
        new Response(
          JSON.stringify(
            completion(
              { content: 'cut' },
              { choices: [{ finish_reason: 'length', message: { content: 'cut' } }] },
            ),
          ),
        ),
      'OpenRouter ended with length',
    ],
  ])('fails once on %s, without the key in the error', async (_, reply, message) => {
    const request = vi.fn(reply);
    const { ctx } = context();
    const error = await createOpenRouterAdapter(request as unknown as typeof fetch)
      .run(input(), ctx)
      .catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain(message);
    expect((error as Error).message).not.toContain(SENTINEL);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('stops at the budget cap after emitting that call’s usage', async () => {
    const { request, calls } = fakeFetch([echoCall(), echoCall()]);
    const { events, ctx } = context();
    const run = createOpenRouterAdapter(request).run(
      input({ mcpServers: [echoServer()], budgetCapUsd: 0.02 }),
      ctx,
    );
    await expect(run).rejects.toBeInstanceOf(BudgetStop);
    expect(calls).toHaveBeenCalledTimes(2);
    expect(events.at(-1)).toMatchObject({
      type: 'usage',
      data: { modelUsage: { 'openai/gpt-test': { costUSD: 0.02 } } },
    });
  });

  it('stops after the turn cap', async () => {
    const { request, calls } = fakeFetch(Array.from({ length: MAX_TURNS }, () => echoCall()));
    const { ctx } = context(async () => false);
    await expect(
      createOpenRouterAdapter(request).run(input({ mcpServers: [echoServer()] }), ctx),
    ).rejects.toThrow(`Stopped after ${MAX_TURNS} model turns`);
    expect(calls).toHaveBeenCalledTimes(MAX_TURNS);
  });

  it('fails before any request when the key is not set on the host, naming the connection', async () => {
    vi.stubEnv('CREWFLOOR_OR_TEST_KEY', '');
    const { request, calls } = fakeFetch([]);
    const { ctx } = context();
    await expect(createOpenRouterAdapter(request).run(input(), ctx)).rejects.toThrow(
      'Connection "Router key" is not configured on this host',
    );
    expect(calls).not.toHaveBeenCalled();
  });

  it('runs without subagents and records one error', async () => {
    const { request } = fakeFetch([]);
    const { events, ctx } = context();
    const subagents = [
      { slug: 'helper', description: 'Helps', instructions: '', model: '', tools: null },
    ];
    await createOpenRouterAdapter(request).run(input({ subagents }), ctx);
    expect(events.filter((e) => e.type === 'error')).toEqual([
      { type: 'error', data: { message: 'Subagents do not run on the OpenRouter loop yet' } },
    ]);
  });
});
