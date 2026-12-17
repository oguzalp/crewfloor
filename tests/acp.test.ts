import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { acpAdapter, acpEvents, acpMcpServer, permissionOutcome } from '../apps/runner/src/acp';
import { acpProfile, opencodePermission } from '../apps/runner/src/acp-profiles';
import { runnerConfig } from '../apps/runner/src/config';
import { withPermissions } from '../apps/runner/src/permissions';
import {
  ACP_PERMISSION,
  agentSchema,
  decide,
  defaultPermissions,
  requestPreview,
  usageEntries,
  type AdapterContext,
  type RunInput,
} from '../packages/shared/src/index';

const original = runnerConfig.opencode;
let dir = '';
let logFile = '';
const input = (over: Partial<RunInput> = {}): RunInput => ({
  id: 'run-1',
  projectId: 'p',
  provider: 'acp',
  acpAgent: 'opencode',
  prompt: 'Write notes',
  model: 'openrouter/deepseek/deepseek-v4',
  baseRef: 'HEAD',
  path: dir,
  skillIds: [],
  skills: [],
  permissions: defaultPermissions,
  ...over,
});
function context(answer: boolean, opts: { unattended?: boolean; signal?: AbortSignal } = {}) {
  const events: { type: string; data: any }[] = [];
  const denied: string[] = [];
  const approve = vi.fn(async () => answer);
  const base: AdapterContext = {
    signal: opts.signal ?? new AbortController().signal,
    unattended: opts.unattended,
    onDenied: (x) => denied.push(x),
    approve,
    emit: async (type, data) => {
      events.push({ type, data });
    },
  };
  return { events, denied, approve, ctx: withPermissions(defaultPermissions, base) };
}
const messages = async () =>
  (await fs.readFile(logFile, 'utf8'))
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'acp-'));
  logFile = path.join(dir, 'log.jsonl');
  runnerConfig.opencode = fileURLToPath(new URL('./fixtures/acp-agent.mjs', import.meta.url));
  await fs.chmod(runnerConfig.opencode, 0o755);
  process.env.FIXTURE_ACP_LOG = logFile;
});
afterAll(async () => {
  runnerConfig.opencode = original;
  delete process.env.FIXTURE_ACP_LOG;
  await fs.rm(dir, { recursive: true, force: true });
});

describe('ACP adapter against a fixture agent (#114, no provider calls)', () => {
  it('runs a turn: permission, tool calls, streamed answer, effort, per-run usage', async () => {
    await fs.rm(logFile, { force: true });
    const { events, ctx } = context(true);
    await acpAdapter.run(input({ effort: 'high', instructions: 'Be brief.' }), ctx);
    const text = events.filter((e) => e.type === 'message').map((e) => e.data.text);
    expect(text.join('')).toBe('Writing.\n\nAnswer: yes. Done.');
    const session = events.find((e) => e.type === 'session')!.data;
    expect(session).toMatchObject({ nativeId: 'acp-1', provider: 'acp', root: true });
    expect(session.effort).toEqual({ requested: 'high', applied: 'high' });
    expect(events.filter((e) => e.type === 'tool').map((e) => e.data.phase)).toEqual([
      'started',
      'completed',
    ]);
    const usage = events.find((e) => e.type === 'usage')!.data;
    const [entry] = usageEntries('acp', usage);
    expect(entry).toMatchObject({
      source: 'acp-1/run-1',
      inputTokens: 10,
      outputTokens: 7,
      cacheReadTokens: 3,
      providerCostUsd: 0.25,
    });
    const log = await messages();
    expect(log[0].params.clientCapabilities).toEqual({
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
    });
    const prompt = log.find((m) => m.method === 'session/prompt');
    expect(prompt.params.prompt[0].text).toBe('Be brief.\n\n---\n\nWrite notes');
    // Never `allow_always`: the answer is the once option.
    expect(log.find((m) => m.id === 1000).result.outcome.optionId).toBe('yes');
  });

  it('refuses a push to main through the hard guard without asking', async () => {
    await fs.rm(logFile, { force: true });
    const { events, approve, denied, ctx } = context(true);
    await acpAdapter.run(input({ prompt: 'PUSH' }), ctx);
    expect(approve).not.toHaveBeenCalled();
    expect(denied).toEqual(['bash: git push origin main']);
    expect(events.some((e) => /default branch/.test(e.data.message ?? ''))).toBe(true);
    expect((await messages()).find((m) => m.id === 1000).result.outcome.optionId).toBe('no');
  });

  it('sends an ask to the inbox attended', async () => {
    const { approve, ctx } = context(true);
    await acpAdapter.run(input({ prompt: 'ASK' }), ctx);
    expect(approve).toHaveBeenCalledWith(
      expect.objectContaining({ method: ACP_PERMISSION, kind: 'execute', title: 'bash' }),
    );
  });

  it('runs attended only until refusals are proven binding (D2)', async () => {
    const { ctx } = context(true, { unattended: true });
    await expect(acpAdapter.run(input({ unattended: true }), ctx)).rejects.toThrow(/attended only/);
  });

  it('cancels the turn with session/cancel', async () => {
    await fs.rm(logFile, { force: true });
    const controller = new AbortController();
    const { ctx } = context(true, { signal: controller.signal });
    const run = acpAdapter.run(input({ prompt: 'WAIT' }), ctx);
    setTimeout(() => controller.abort(), 300);
    await run;
    expect((await messages()).some((m) => m.method === 'session/cancel')).toBe(true);
  });

  it('fails on a stop reason other than end_turn', async () => {
    const { ctx } = context(true);
    await expect(acpAdapter.run(input({ prompt: 'STOP' }), ctx)).rejects.toThrow(
      'OpenCode stopped: max_tokens',
    );
  });

  it('continues with session/load without replaying the history', async () => {
    await fs.rm(logFile, { force: true });
    const { events, ctx } = context(true);
    await acpAdapter.run(input({ sessionId: 'acp-1', instructions: 'Be brief.' }), ctx);
    const text = events
      .filter((e) => e.type === 'message')
      .map((e) => e.data.text)
      .join('');
    expect(text).not.toContain('REPLAYED');
    const log = await messages();
    expect(log.some((m) => m.method === 'session/new')).toBe(false);
    expect(log.find((m) => m.method === 'session/prompt').params.prompt[0].text).toBe(
      'Write notes',
    );
  });

  it('reports a missing agent binary by name', async () => {
    runnerConfig.opencode = path.join(dir, 'missing-opencode');
    try {
      await expect(acpAdapter.run(input(), context(true).ctx)).rejects.toThrow(/not installed/);
    } finally {
      runnerConfig.opencode = fileURLToPath(new URL('./fixtures/acp-agent.mjs', import.meta.url));
    }
  });
});

describe('ACP pieces', () => {
  it('classifies ACP permission requests', () => {
    const req = (kind: string, input: object = {}) => ({ method: ACP_PERMISSION, kind, input });
    expect(decide(defaultPermissions, req('read')).decision).toBe('allow');
    expect(decide({ ...defaultPermissions, write: 'deny' }, req('edit')).decision).toBe('deny');
    expect(decide(defaultPermissions, req('fetch')).decision).toBe('ask');
    expect(decide(defaultPermissions, req('execute', { command: 'ls' })).decision).toBe('ask');
    expect(
      decide({ ...defaultPermissions, bash: 'allow' }, req('execute', { command: 'git push' }))
        .decision,
    ).toBe('deny');
    expect(decide(defaultPermissions, req('other')).decision).toBe('ask');
    expect(
      requestPreview({ ...req('execute', { command: 'npm test' }), title: 'bash' }),
    ).toMatchObject({ kind: 'command', title: 'bash', body: 'npm test' });
  });

  it('never picks allow_always and falls back to cancelled', () => {
    const opts = [{ optionId: 'a', kind: 'allow_always' }];
    expect(permissionOutcome(opts, true)).toEqual({ outcome: { outcome: 'cancelled' } });
    expect(permissionOutcome([...opts, { optionId: 'r', kind: 'reject_always' }], false)).toEqual({
      outcome: { outcome: 'selected', optionId: 'r' },
    });
  });

  it('pins OpenCode to ask, denies denied categories, outranks the project config', () => {
    const perms = opencodePermission({ ...defaultPermissions, write: 'deny', external: 'deny' });
    expect(perms).toMatchObject({
      '*': 'ask',
      skill: 'allow',
      read: 'allow',
      edit: 'deny',
      bash: 'ask',
      webfetch: 'deny',
    });
    const env = acpProfile('opencode').env(input({ permissions: defaultPermissions }));
    expect(JSON.parse(env.OPENCODE_CONFIG_CONTENT!)).toMatchObject({
      model: 'openrouter/deepseek/deepseek-v4',
      share: 'disabled',
    });
    expect(env.RUNNER_TOKEN).toBeUndefined();
  });

  it('passes an OpenRouter connection as OPENROUTER_API_KEY', () => {
    vi.stubEnv('FIXTURE_OR_KEY', 'sk-or-test');
    const env = acpProfile('opencode').env(
      input({
        connection: {
          name: 'OR',
          kind: 'openrouter_key',
          credentialRef: 'FIXTURE_OR_KEY',
          sealed: null,
          keyId: null,
          baseUrl: null,
        },
      }),
    );
    expect(env.OPENROUTER_API_KEY).toBe('sk-or-test');
    expect(env.FIXTURE_OR_KEY).toBeUndefined();
    vi.unstubAllEnvs();
  });

  it('maps MCP servers and updates', () => {
    const base = {
      args: [],
      url: null,
      envRefs: {},
      headerRefs: {},
      bearerTokenRef: null,
      tools: null,
    };
    expect(
      acpMcpServer({
        ...base,
        name: 'a',
        transport: 'stdio',
        command: 'x',
        env: { K: 'v' },
        headers: {},
      }),
    ).toEqual({ name: 'a', command: 'x', args: [], env: [{ name: 'K', value: 'v' }] });
    expect(
      acpEvents(
        { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'x' } },
        's',
        0,
      ),
    ).toEqual([]);
    expect(
      acpEvents(
        { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'in_progress' },
        's',
        0,
      ),
    ).toEqual([]);
  });

  it('requires an ACP agent on acp agents only', () => {
    const agent = { name: 'Coder', runtime: 'acp', model: '', effort: null };
    expect(agentSchema.safeParse(agent).success).toBe(false);
    expect(agentSchema.safeParse({ ...agent, acpAgent: 'opencode' }).success).toBe(true);
    expect(
      agentSchema.safeParse({ ...agent, runtime: 'claude', acpAgent: 'opencode' }).success,
    ).toBe(false);
  });
});
