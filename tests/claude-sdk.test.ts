import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Options } from '@anthropic-ai/claude-agent-sdk';
import { createClaudeCliAdapter } from '../apps/runner/src/claude';
import { BudgetStop, ProviderLimitStop, providerLimitFrom } from '../apps/runner/src/claude-events';
import {
  createClaudeSdkAdapter,
  mcpToolGranted,
  usesClaudeSdk,
  CLAUDE_SDK_TESTED_VERSION,
  type QueryFn,
} from '../apps/runner/src/claude-sdk';
import { providerEnvironment, runnerConfig } from '../apps/runner/src/config';
import type { AdapterContext, RunInput, RunMcpServer } from '../packages/shared/src/index';

const SENTINEL = 'sk-ant-sentinel-0123456789abcdef';
const input: RunInput = {
  id: 'fixture',
  projectId: 'fixture',
  provider: 'claude',
  prompt: 'Fixture only',
  model: 'sonnet',
  baseRef: 'HEAD',
  path: '/tmp/fixture',
  skillIds: [],
  skills: [],
  instructions: 'Agent rules',
  connection: {
    name: 'Work key',
    kind: 'anthropic_key',
    credentialRef: 'CREWFLOOR_SDK_TEST_KEY',
    baseUrl: null,
  },
  subagents: [
    { slug: 'reviewer', description: 'Reviews', instructions: '', model: 'haiku', tools: ['Read'] },
  ],
};

const originalClaude = runnerConfig.claude;
beforeAll(async () => {
  runnerConfig.claude = fileURLToPath(new URL('./fixtures/claude-cli.mjs', import.meta.url));
  await fs.mkdir(input.path, { recursive: true });
});
afterAll(() => {
  runnerConfig.claude = originalClaude;
});
afterEach(() => vi.unstubAllEnvs());

function context(allow: boolean, signal = new AbortController().signal) {
  const events: { type: string; data: any }[] = [];
  const ctx: AdapterContext = {
    signal,
    approve: vi.fn(async () => allow),
    emit: async (type, data) => {
      events.push({ type, data });
    },
  };
  return { events, ctx };
}

const init = { type: 'system', subtype: 'init', session_id: 'root', uuid: 'init' };
const result = (extra: Record<string, unknown>) => ({ type: 'result', usage: {}, ...extra });

/** Replays the same conversation as tests/fixtures/claude-cli.mjs through the SDK's callbacks. */
async function* conversation(options: Options, prompt: string) {
  yield init;
  if (prompt === 'EOF') return;
  const decision = await options.canUseTool!(
    'Write',
    { file_path: '/tmp/fixture/test.txt' },
    { signal: new AbortController().signal, toolUseID: 'tool-1', requestId: 'permission-1' },
  );
  if (decision.behavior === 'deny') {
    yield result({ is_error: true, errors: ['Fixture failure'] });
    return;
  }
  yield {
    type: 'system',
    subtype: 'task_started',
    task_id: 'child',
    subagent_type: 'Reviewer',
    description: 'Review',
    uuid: 'task',
    session_id: 'root',
  };
  yield {
    type: 'stream_event',
    event: { type: 'message_start', message: { id: 'm1' } },
    parent_tool_use_id: null,
  };
  yield {
    type: 'stream_event',
    event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hello' } },
    parent_tool_use_id: null,
  };
  yield {
    type: 'assistant',
    message: { id: 'm1', content: [{ type: 'text', text: 'Hello' }] },
    parent_tool_use_id: null,
  };
  yield result({
    is_error: false,
    usage: { input_tokens: 12, cache_read_input_tokens: 4 },
    total_cost_usd: 0.001,
    modelUsage: {
      'claude-sonnet-5-5': {
        inputTokens: 12,
        outputTokens: 30,
        cacheReadInputTokens: 4,
        cacheCreationInputTokens: 8,
        costUSD: 0.001,
      },
    },
  });
}

function fakeQuery(script: (options: Options, prompt: string) => AsyncGenerator<unknown>) {
  const calls: Options[] = [];
  const interrupt = vi.fn(async () => undefined);
  const query = (({ prompt, options }) => {
    calls.push(options);
    return Object.assign(script(options, prompt), { interrupt });
  }) as QueryFn;
  return { query, calls, interrupt };
}

describe('Claude Agent SDK adapter (no provider calls)', () => {
  it('emits the same event types in the same order as the CLI adapter', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    const cli = context(true);
    await createClaudeCliAdapter().run(input, cli.ctx);
    const sdk = context(true);
    const { query, calls } = fakeQuery(conversation);
    await createClaudeSdkAdapter(query).run(input, sdk.ctx);

    expect(sdk.events.map((e) => e.type)).toEqual(cli.events.map((e) => e.type));
    expect(sdk.ctx.approve).toHaveBeenCalledWith(
      expect.objectContaining({ toolName: 'Write', toolUseId: 'tool-1' }),
    );
    expect(
      sdk.events.find((e) => e.type === 'session' && e.data.nativeId === 'child')?.data.parentId,
    ).toBe('root');
    expect(sdk.events.find((e) => e.type === 'usage')?.data).toMatchObject({
      cache_read_input_tokens: 4,
      costUsd: 0.001,
      costSource: 'provider_estimate',
      modelUsage: { 'claude-sonnet-5-5': expect.objectContaining({ inputTokens: 12 }) },
    });
    expect(calls[0]).toMatchObject({
      cwd: input.path,
      model: 'sonnet',
      systemPrompt: { type: 'preset', preset: 'claude_code', append: 'Agent rules' },
      settingSources: ['project'],
      permissionMode: 'default',
      includePartialMessages: true,
      strictMcpConfig: true,
      mcpServers: {},
      agents: {
        reviewer: { description: 'Reviews', prompt: 'Reviews', model: 'haiku', tools: ['Read'] },
      },
    });
    expect(calls[0].env?.ANTHROPIC_API_KEY).toBe(SENTINEL);
    expect(JSON.stringify(sdk.events)).not.toContain(SENTINEL);
  });

  it('continues a session by its provider id', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    const { query, calls } = fakeQuery(conversation);
    await createClaudeSdkAdapter(query).run({ ...input, sessionId: 'root' }, context(true).ctx);
    expect(calls[0].resume).toBe('root');
  });

  it('passes denials to the SDK and propagates its final failure', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    const { query } = fakeQuery(conversation);
    await expect(createClaudeSdkAdapter(query).run(input, context(false).ctx)).rejects.toThrow(
      'Fixture failure',
    );
  });

  it('propagates a provider error', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    const { query } = fakeQuery(async function* () {
      yield init;
      throw new Error('Provider unavailable');
    });
    await expect(createClaudeSdkAdapter(query).run(input, context(true).ctx)).rejects.toThrow(
      'Provider unavailable',
    );
  });

  it('does not interpret an iterator that ends without a result as success', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    const { query } = fakeQuery(conversation);
    await expect(
      createClaudeSdkAdapter(query).run({ ...input, prompt: 'EOF' }, context(true).ctx),
    ).rejects.toThrow('without a final result');
  });

  it('interrupts the query when the run is cancelled', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    const controller = new AbortController();
    const { query, interrupt } = fakeQuery(async function* (options) {
      yield init;
      controller.abort();
      // A real interrupted query ends with an error result; the adapter must still say cancelled.
      expect(options.abortController?.signal.aborted).toBe(false);
      yield result({ is_error: true, errors: ['Interrupted'] });
    });
    await expect(
      createClaudeSdkAdapter(query).run(input, context(true, controller.signal).ctx),
    ).rejects.toThrow('Cancelled');
    expect(interrupt).toHaveBeenCalled();
  });

  it('passes the run cap as maxBudgetUsd only when the run has one', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    const { query, calls } = fakeQuery(conversation);
    await createClaudeSdkAdapter(query).run({ ...input, budgetCapUsd: 2.5 }, context(true).ctx);
    await createClaudeSdkAdapter(query).run(input, context(true).ctx);
    expect(calls[0].maxBudgetUsd).toBe(2.5);
    expect(calls[1]).not.toHaveProperty('maxBudgetUsd');
  });

  it('asks a workflow step for its report as structured output and records it (#106)', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    const report = { status: 'success', summary: 'Opened PR 7', warnings: ['Slow test'] };
    const { query, calls } = fakeQuery(async function* () {
      yield init;
      yield {
        type: 'assistant',
        message: {
          id: 'm1',
          content: [
            { type: 'text', text: 'All done.' },
            { type: 'tool_use', id: 'so-1', name: 'StructuredOutput', input: report },
          ],
        },
        parent_tool_use_id: null,
      };
      yield {
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 'so-1', content: 'ok' }] },
        parent_tool_use_id: null,
      };
      yield result({ is_error: false, result: '', structured_output: report });
    });
    const { ctx, events } = context(true);
    await createClaudeSdkAdapter(query).run({ ...input, stepReport: true }, ctx);
    await createClaudeSdkAdapter(query).run(input, context(true).ctx);
    expect(calls[0].outputFormat).toMatchObject({ type: 'json_schema' });
    expect((calls[0].outputFormat as { schema: { required: string[] } }).schema.required).toEqual([
      'status',
      'summary',
    ]);
    expect(calls[1]).not.toHaveProperty('outputFormat');
    // The report is a message of its own; the StructuredOutput call is no tool step of the run.
    expect(events.find((e) => e.data.kind === 'report')?.data).toEqual({
      kind: 'report',
      text: 'Opened PR 7',
      report,
    });
    expect(events.filter((e) => e.type === 'tool')).toEqual([]);
  });

  it('keeps a run that returned no valid report, so the workflow falls back (#106)', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    const { query } = fakeQuery(async function* () {
      yield init;
      yield result({
        subtype: 'error_max_structured_output_retries',
        is_error: true,
        errors: ['Could not produce valid output'],
      });
    });
    const { ctx, events } = context(true);
    await expect(
      createClaudeSdkAdapter(query).run({ ...input, stepReport: true }, ctx),
    ).resolves.toBeUndefined();
    expect(events.find((e) => e.type === 'error')?.data.message).toMatch(/no valid report/);
  });

  it('ends a run at its cap as a BudgetStop and still records its usage', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    const { query } = fakeQuery(async function* () {
      yield init;
      yield result({
        subtype: 'error_max_budget_usd',
        is_error: true,
        errors: ['Reached maximum budget ($2.5)'],
        usage: { input_tokens: 40 },
        total_cost_usd: 2.6,
      });
    });
    const { ctx, events } = context(true);
    const run = createClaudeSdkAdapter(query).run({ ...input, budgetCapUsd: 2.5 }, ctx);
    await expect(run).rejects.toBeInstanceOf(BudgetStop);
    await expect(run).rejects.toThrow('Reached maximum budget');
    expect(events.find((e) => e.type === 'usage')?.data).toMatchObject({
      input_tokens: 40,
      costUsd: 2.6,
    });
  });

  it('reports plan usage and ends a refused run as a ProviderLimitStop with its reset (#100)', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    const resetsAt = 1_765_746_000;
    const { query } = fakeQuery(async function* () {
      yield init;
      yield {
        type: 'rate_limit_event',
        rate_limit_info: {
          status: 'rejected',
          resetsAt,
          rateLimitType: 'five_hour',
          utilization: 100,
        },
      };
      yield result({
        is_error: true,
        result: "You've hit your 5-hour limit · resets 9pm (Europe/Berlin)",
        usage: { input_tokens: 1 },
        total_cost_usd: 0,
      });
    });
    const { ctx, events } = context(true);
    const run = createClaudeSdkAdapter(query).run(input, ctx);
    await expect(run).rejects.toBeInstanceOf(ProviderLimitStop);
    await expect(run).rejects.toMatchObject({ resetsAt: new Date(resetsAt * 1000).toISOString() });
    expect(events.find((e) => e.type === 'rate_limit')?.data).toEqual({
      status: 'rejected',
      window: 'five_hour',
      utilization: 100,
      resetsAt: new Date(resetsAt * 1000).toISOString(),
    });
  });

  it('recognises a usage limit from the error text alone (#100)', () => {
    expect(
      providerLimitFrom(new Error("You've hit your 5-hour limit · resets 9pm")),
    ).toBeInstanceOf(ProviderLimitStop);
    expect(
      providerLimitFrom(new Error("You've hit your usage limit. Try again later.")),
    ).not.toBeNull();
    expect(providerLimitFrom(new Error('Rate limit reached for requests'))).not.toBeNull();
    expect(providerLimitFrom(new Error('Claude run failed: tool error'))).toBeNull();
    expect(providerLimitFrom(new BudgetStop('Reached maximum budget'))).toBeNull();
  });

  it('fails before any provider call when the credential is missing', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', '');
    const { query, calls } = fakeQuery(conversation);
    await expect(createClaudeSdkAdapter(query).run(input, context(true).ctx)).rejects.toThrow(
      'Connection "Work key" is not configured on this host',
    );
    expect(calls).toHaveLength(0);
  });
});

describe('Claude adapter selection and MCP grants', () => {
  it('uses the SDK only for API-key connections', () => {
    expect(usesClaudeSdk(input)).toBe(true);
    expect(
      usesClaudeSdk({ ...input, connection: { ...input.connection!, kind: 'openrouter_key' } }),
    ).toBe(true);
    expect(
      usesClaudeSdk({
        ...input,
        connection: { ...input.connection!, kind: 'claude_local_login', credentialRef: null },
      }),
    ).toBe(false);
    expect(usesClaudeSdk({ ...input, connection: null })).toBe(false);
    expect(usesClaudeSdk({ ...input, provider: 'codex' })).toBe(false);
  });

  const docs: RunMcpServer = {
    name: 'docs',
    transport: 'stdio',
    command: 'docs-mcp',
    args: ['--stdio'],
    url: null,
    envRefs: { DOCS_TOKEN: 'CREWFLOOR_DOCS_REF' },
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
    headerRefs: { 'X-Api-Key': 'CREWFLOOR_WIKI_REF' },
    bearerTokenRef: 'CREWFLOOR_WIKI_BEARER',
    tools: null,
  };

  it('matches MCP tools against the granted servers and tool lists', () => {
    expect(mcpToolGranted('mcp__docs__search', [docs, wiki])).toBe(true);
    expect(mcpToolGranted('mcp__docs__delete', [docs, wiki])).toBe(false);
    expect(mcpToolGranted('mcp__wiki__anything', [docs, wiki])).toBe(true);
    expect(mcpToolGranted('mcp__secrets__read', [docs, wiki])).toBe(false);
    expect(mcpToolGranted('mcp__docs__search', [])).toBe(false);
    // Plugin MCP tools are `mcp__plugin_<plugin>_<server>__<tool>`; names have no `_`.
    const notes = [{ name: 'notes', path: '/p/notes' }];
    expect(mcpToolGranted('mcp__plugin_notes_store__save', [], notes)).toBe(true);
    expect(mcpToolGranted('mcp__plugin_notes-pro_store__save', [], notes)).toBe(false);
    expect(mcpToolGranted('mcp__plugin_other_store__save', [docs], notes)).toBe(false);
  });

  it('loads effective host plugins as local plugins and gates their MCP tools by plugin', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    const { query, calls } = fakeQuery(conversation);
    const { ctx, events } = context(true);
    const plugins = [{ name: 'notes', path: '/host/.claude/plugins/cache/m/notes/1.0.0' }];
    await createClaudeSdkAdapter(query).run({ ...input, mcpServers: [], plugins }, ctx);
    expect(calls[0].plugins).toEqual([{ type: 'local', path: plugins[0].path }]);
    expect(calls[0].settingSources).toEqual(['project']);
    const gate = calls[0].hooks!.PreToolUse![0].hooks[0];
    const call = (tool_name: string) =>
      gate({ hook_event_name: 'PreToolUse', tool_name } as any, undefined, {
        signal: new AbortController().signal,
      });
    expect(await call('mcp__plugin_notes_store__save')).toEqual({});
    expect(await call('mcp__plugin_other_store__save')).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' },
    });
    expect(events.filter((e) => e.type === 'error').map((e) => e.data.toolName)).toEqual([
      'mcp__plugin_other_store__save',
    ]);
    const plain = fakeQuery(conversation);
    await createClaudeSdkAdapter(plain.query).run(input, context(true).ctx);
    expect(plain.calls[0].plugins).toBeUndefined();
  });

  it("starts the plugin's own MCP servers under strict mode; a granted name wins (#159)", async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    vi.stubEnv('CREWFLOOR_DOCS_REF', 'docs-secret');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-sdk-plugin-'));
    await fs.writeFile(
      path.join(dir, '.mcp.json'),
      JSON.stringify({ store: { command: '${CLAUDE_PLUGIN_ROOT}/store' }, docs: { command: 'x' } }),
    );
    const { query, calls } = fakeQuery(conversation);
    const { ctx, events } = context(true);
    const plugins = [{ name: 'notes', path: dir }];
    const clash = { ...docs, name: 'plugin_notes_docs' };
    await createClaudeSdkAdapter(query).run({ ...input, mcpServers: [clash], plugins }, ctx);
    expect(calls[0].strictMcpConfig).toBe(true);
    expect(calls[0].mcpServers).toEqual({
      plugin_notes_store: { type: 'stdio', command: `${dir}/store` },
      plugin_notes_docs: {
        type: 'stdio',
        command: 'docs-mcp',
        args: ['--stdio'],
        env: { DOCS_TOKEN: 'docs-secret' },
      },
    });
    expect(events.filter((e) => e.type === 'error').map((e) => e.data.message)).toEqual([
      'Plugin notes MCP server docs was not started: a granted MCP server has the same name',
    ]);
    const gate = calls[0].hooks!.PreToolUse![0].hooks[0];
    const call = (tool_name: string) =>
      gate({ hook_event_name: 'PreToolUse', tool_name } as any, undefined, {
        signal: new AbortController().signal,
      });
    expect(await call('mcp__plugin_notes_store__save')).toEqual({});
    expect(await call('mcp__other__save')).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' },
    });
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('removes trimmed tools, sets tool search and records the config hash', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    const { query, calls } = fakeQuery(conversation);
    const { ctx, events } = context(true);
    const lean = {
      disallowedTools: ['Bash', 'WebFetch', 'WebSearch'],
      toolSearch: 'off' as const,
      configHash: 'a'.repeat(64),
    };
    await createClaudeSdkAdapter(query).run({ ...input, ...lean }, ctx);
    expect(calls[0].disallowedTools).toEqual(lean.disallowedTools);
    expect(calls[0].env?.ENABLE_TOOL_SEARCH).toBe('false');
    expect(events.find((e) => e.type === 'session' && e.data.root)?.data.configHash).toBe(
      lean.configHash,
    );
    const plain = fakeQuery(conversation);
    await createClaudeSdkAdapter(plain.query).run(input, context(true).ctx);
    expect(plain.calls[0].disallowedTools).toBeUndefined();
    expect(plain.calls[0].allowedTools).toBeUndefined();
    // #26: the agent's Bash allow rules skip canUseTool.
    const ruled = fakeQuery(conversation);
    await createClaudeSdkAdapter(ruled.query).run(
      { ...input, allowedTools: ['Bash(pnpm test:*)'] },
      context(true).ctx,
    );
    expect(ruled.calls[0].allowedTools).toEqual(['Bash(pnpm test:*)']);
  });

  it('configures only registry servers, over initialize, with resolved env and headers', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    vi.stubEnv('CREWFLOOR_DOCS_REF', 'docs-secret');
    vi.stubEnv('CREWFLOOR_WIKI_REF', 'wiki-secret');
    vi.stubEnv('CREWFLOOR_WIKI_BEARER', 'wiki-bearer');
    const { query, calls } = fakeQuery(conversation);
    const { ctx, events } = context(true);
    await createClaudeSdkAdapter(query).run({ ...input, mcpServers: [docs, wiki] }, ctx);
    expect(calls[0]).toMatchObject({
      strictMcpConfig: true,
      mcpServersDelivery: 'initialize',
      mcpServers: {
        docs: {
          type: 'stdio',
          command: 'docs-mcp',
          args: ['--stdio'],
          env: { DOCS_TOKEN: 'docs-secret' },
        },
        wiki: {
          type: 'http',
          url: 'https://wiki.example/mcp',
          headers: { 'X-Api-Key': 'wiki-secret', Authorization: 'Bearer wiki-bearer' },
        },
      },
    });
    expect(Object.keys(calls[0].mcpServers!)).toEqual(['docs', 'wiki']);
    expect(JSON.stringify(events)).not.toContain('docs-secret');
  });

  it('fails before any provider call when an MCP env ref is missing', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    vi.stubEnv('CREWFLOOR_DOCS_REF', '');
    const { query, calls } = fakeQuery(conversation);
    await expect(
      createClaudeSdkAdapter(query).run({ ...input, mcpServers: [docs] }, context(true).ctx),
    ).rejects.toThrow('MCP server "docs" needs CREWFLOOR_DOCS_REF, which is not set on this host');
    expect(calls).toHaveLength(0);
  });

  it('denies ungranted MCP tools in a PreToolUse hook and records an error event', async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    vi.stubEnv('CREWFLOOR_DOCS_REF', 'docs-secret');
    const { query, calls } = fakeQuery(conversation);
    const { ctx, events } = context(true);
    await createClaudeSdkAdapter(query).run({ ...input, mcpServers: [docs] }, ctx);
    const gate = calls[0].hooks!.PreToolUse![0].hooks[0];
    const call = (tool_name: string) =>
      gate({ hook_event_name: 'PreToolUse', tool_name } as any, undefined, {
        signal: new AbortController().signal,
      });
    expect(await call('mcp__docs__search')).toEqual({});
    expect(events.filter((e) => e.type === 'error')).toEqual([]);
    expect(await call('mcp__docs__delete')).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' },
    });
    expect(events.filter((e) => e.type === 'error').map((e) => e.data)).toEqual([
      { message: 'MCP tool not granted: mcp__docs__delete', toolName: 'mcp__docs__delete' },
    ]);
  });

  it("denies built-in calls the agent's permissions deny in the same hook (#111)", async () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    const { query, calls } = fakeQuery(conversation);
    const { ctx, events } = context(true);
    const permissions = {
      read: 'allow',
      write: 'deny',
      bash: 'allow',
      push: 'deny',
      merge: 'deny',
      external: 'allow',
    } as const;
    await createClaudeSdkAdapter(query).run({ ...input, permissions }, ctx);
    expect(calls[0].hooks!.PreToolUse![0].matcher).toBeUndefined();
    expect(calls[0].env?.CLAUDE_CODE_DISABLE_CRON).toBe('1');
    const gate = calls[0].hooks!.PreToolUse![0].hooks[0];
    const call = (tool_name: string, tool_input: object) =>
      gate({ hook_event_name: 'PreToolUse', tool_name, tool_input } as any, undefined, {
        signal: new AbortController().signal,
      });
    expect(await call('Bash', { command: 'git push origin feature' })).toMatchObject({
      hookSpecificOutput: {
        permissionDecision: 'deny',
        permissionDecisionReason: expect.stringContaining('deny push'),
      },
    });
    expect(await call('Write', { file_path: 'a.ts' })).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' },
    });
    // Allowed calls, tools Crewfloor does not classify and the platform tools pass untouched.
    expect(await call('Bash', { command: 'npm test' })).toEqual({});
    expect(await call('TodoWrite', {})).toEqual({});
    expect(await call('mcp__crewfloor__handoff', {})).toEqual({});
    expect(events.filter((e) => e.type === 'error').map((e) => e.data.toolName)).toEqual([
      'Bash',
      'Write',
    ]);
  });

  it('pins the SDK version it reports', async () => {
    const pkg = JSON.parse(
      await fs.readFile(new URL('../apps/runner/package.json', import.meta.url), 'utf8'),
    );
    expect(pkg.dependencies['@anthropic-ai/claude-agent-sdk']).toBe(CLAUDE_SDK_TESTED_VERSION);
  });
});

describe('providerEnvironment connection resolution', () => {
  const connection = input.connection!;
  it('puts an Anthropic key on the child and strips other Anthropic endpoints', () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    vi.stubEnv('ANTHROPIC_BASE_URL', 'https://elsewhere.example');
    vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'other-token');
    vi.stubEnv('RUNNER_TOKEN', 'runner-secret');
    const env = providerEnvironment('claude', connection);
    expect(env.ANTHROPIC_API_KEY).toBe(SENTINEL);
    expect(env.ANTHROPIC_BASE_URL).toBeUndefined();
    expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(env.RUNNER_TOKEN).toBeUndefined();
  });

  it('points OpenRouter connections at its Anthropic endpoint with an empty API key', () => {
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', SENTINEL);
    vi.stubEnv('ANTHROPIC_API_KEY', 'host-anthropic-key');
    vi.stubEnv('DATABASE_URL', 'database-secret');
    const openrouter = { ...connection, kind: 'openrouter_key' as const };
    const env = providerEnvironment('claude', openrouter);
    expect(env).toMatchObject({
      ANTHROPIC_BASE_URL: 'https://openrouter.ai/api',
      ANTHROPIC_AUTH_TOKEN: SENTINEL,
      ANTHROPIC_API_KEY: '',
    });
    expect(env.DATABASE_URL).toBeUndefined();
    expect(
      providerEnvironment('claude', { ...openrouter, baseUrl: 'https://proxy.example/api' })
        .ANTHROPIC_BASE_URL,
    ).toBe('https://proxy.example/api');
  });

  it('leaves local sign-in to the CLI and names a missing connection without its value', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'host-anthropic-key');
    const local = { ...connection, kind: 'claude_local_login' as const, credentialRef: null };
    expect(providerEnvironment('claude', local).ANTHROPIC_API_KEY).toBe('host-anthropic-key');
    vi.stubEnv('CREWFLOOR_SDK_TEST_KEY', '');
    expect(() => providerEnvironment('claude', connection)).toThrow(
      'Connection "Work key" is not configured on this host',
    );
  });
});
