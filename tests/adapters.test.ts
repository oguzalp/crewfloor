import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createClaudeCliAdapter } from '../apps/runner/src/claude';
import { BudgetStop } from '../apps/runner/src/claude-events';
import { providerEnvironment, runnerConfig } from '../apps/runner/src/config';
import type { AdapterContext, RunInput, RunMcpServer } from '../packages/shared/src/index';

const originalClaude = runnerConfig.claude;
const input: RunInput = {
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

beforeAll(async () => {
  runnerConfig.claude = fileURLToPath(new URL('./fixtures/claude-cli.mjs', import.meta.url));
  await fs.chmod(runnerConfig.claude, 0o755);
  await fs.mkdir(input.path, { recursive: true });
});
afterAll(() => {
  runnerConfig.claude = originalClaude;
});

function context(allow: boolean) {
  const events: { type: string; data: any }[] = [];
  const ctx: AdapterContext = {
    signal: new AbortController().signal,
    approve: vi.fn(async () => allow),
    emit: async (type, data) => {
      events.push({ type, data });
    },
  };
  return { events, ctx };
}

describe('Claude CLI protocol fixtures (no provider calls)', () => {
  it('bridges streamed responses, approvals, subagents and actual usage', async () => {
    const { events, ctx } = context(true);
    await createClaudeCliAdapter().run(input, ctx);
    expect(ctx.approve).toHaveBeenCalledWith(
      expect.objectContaining({ toolName: 'Write', toolUseId: 'tool-1' }),
    );
    expect(events.filter((event) => event.type === 'message')).toHaveLength(1);
    expect(
      events.find((event) => event.type === 'session' && event.data.nativeId === 'child')?.data
        .parentId,
    ).toBe('root');
    expect(events.find((event) => event.type === 'usage')?.data.cache_read_input_tokens).toBe(4);
    expect(Object.keys(events.find((event) => event.type === 'usage')?.data.modelUsage)).toEqual([
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
    ]);
  });

  it("denies a pre-approved call in the PreToolUse hook when the agent's permissions deny it (#111)", async () => {
    const permissions = {
      read: 'allow',
      write: 'allow',
      bash: 'allow',
      push: 'deny',
      merge: 'deny',
      external: 'allow',
    } as const;
    const blocked = context(true);
    const onDenied = vi.fn();
    await createClaudeCliAdapter().run(
      { ...input, permissions, prompt: 'HOOK git push origin feature' },
      { ...blocked.ctx, onDenied },
    );
    expect(blocked.events.find((e) => e.type === 'error')?.data).toMatchObject({
      message: expect.stringContaining("This agent's permissions deny push"),
      toolName: 'Bash',
    });
    expect(onDenied).toHaveBeenCalledWith('Bash: git push origin feature');
    expect(blocked.events.find((e) => e.type === 'message')?.data.text).toBe('Blocked');
    // The guard holds with no agent permissions at all (agentless launches) ...
    const guard = context(true);
    await createClaudeCliAdapter().run(
      { ...input, prompt: 'HOOK git push origin main' },
      guard.ctx,
    );
    expect(guard.events.find((e) => e.type === 'message')?.data.text).toBe('Blocked');
    // ... and an allowed command is left to Claude's own rules: the hook answers nothing.
    const ran = context(true);
    await createClaudeCliAdapter().run({ ...input, permissions, prompt: 'HOOK npm test' }, ran.ctx);
    expect(ran.events.find((e) => e.type === 'message')?.data.text).toBe('Ran');
    expect(ran.events.some((e) => e.type === 'error')).toBe(false);
  });

  it('passes denials to the CLI and propagates its final failure', async () => {
    await expect(createClaudeCliAdapter().run(input, context(false).ctx)).rejects.toThrow(
      'Fixture failure',
    );
  });

  it('does not interpret transport EOF as successful execution', async () => {
    await expect(
      createClaudeCliAdapter().run({ ...input, prompt: 'EOF' }, context(true).ctx),
    ).rejects.toThrow('without a final result');
  });

  it('survives EPIPE on the CLI stdin and reports the run through its exit (#50)', async () => {
    const adapter = createClaudeCliAdapter((command, argv, options) => {
      const child = spawn(command, argv, options);
      const epipe = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
      setImmediate(() => child.stdin.emit('error', epipe));
      return child;
    });
    await expect(adapter.run({ ...input, prompt: 'EOF' }, context(true).ctx)).rejects.toThrow(
      'without a final result',
    );
  });

  it('passes the run cap to the CLI and reports its budget stop with usage', async () => {
    let args: string[] = [];
    const adapter = createClaudeCliAdapter((command, argv, options) => {
      args = argv;
      return spawn(command, argv, options);
    });
    const { events, ctx } = context(true);
    const run = adapter.run({ ...input, prompt: 'BUDGET', budgetCapUsd: 0.5 }, ctx);
    await expect(run).rejects.toBeInstanceOf(BudgetStop);
    await expect(run).rejects.toThrow('Reached maximum budget');
    expect(args).toContain('--max-budget-usd');
    expect(args[args.indexOf('--max-budget-usd') + 1]).toBe('0.5');
    expect(events.find((e) => e.type === 'usage')?.data).toMatchObject({ costUsd: 0.52 });

    await adapter.run(input, context(true).ctx);
    expect(args).not.toContain('--max-budget-usd');
  });

  it('passes the step report schema to the CLI only for a reporting workflow step (#106)', async () => {
    let args: string[] = [];
    const adapter = createClaudeCliAdapter((command, argv, options) => {
      args = argv;
      return spawn(command, argv, options);
    });
    await adapter.run({ ...input, stepReport: true }, context(true).ctx);
    const schema = JSON.parse(args[args.indexOf('--json-schema') + 1]);
    expect(schema).toMatchObject({ type: 'object', required: ['status', 'summary'] });
    await adapter.run(input, context(true).ctx);
    expect(args).not.toContain('--json-schema');
  });

  it('keeps control-plane credentials out of provider environments', () => {
    vi.stubEnv('APP_TOKEN', 'app-secret');
    vi.stubEnv('RUNNER_TOKEN', 'runner-secret');
    vi.stubEnv('DATABASE_URL', 'database-secret');
    vi.stubEnv('ANTHROPIC_API_KEY', 'claude-secret');
    const codex = providerEnvironment('codex');
    const claude = providerEnvironment('claude');
    expect(codex.APP_TOKEN).toBeUndefined();
    expect(codex.RUNNER_TOKEN).toBeUndefined();
    expect(codex.DATABASE_URL).toBeUndefined();
    expect(codex.ANTHROPIC_API_KEY).toBeUndefined();
    expect(claude.APP_TOKEN).toBeUndefined();
    expect(claude.ANTHROPIC_API_KEY).toBe('claude-secret');
    vi.unstubAllEnvs();
  });
});

describe('Claude CLI MCP grants (no provider calls)', () => {
  const docs: RunMcpServer = {
    name: 'docs',
    transport: 'stdio',
    command: 'docs-mcp',
    args: [],
    url: null,
    envRefs: { DOCS_TOKEN: 'CREWFLOOR_CLI_DOCS_REF' },
    headerRefs: {},
    bearerTokenRef: null,
    tools: ['search'],
  };
  const agentRun = (prompt: string) => ({ ...input, prompt, mcpServers: [docs] });
  const originalState = runnerConfig.state;
  beforeAll(async () => {
    runnerConfig.state = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-cli-mcp-'));
  });
  afterAll(async () => {
    await fs.rm(runnerConfig.state, { recursive: true, force: true });
    runnerConfig.state = originalState;
  });
  /** Spawns the fixture, capturing argv and the MCP config file as it exists at spawn time. */
  function capture() {
    const seen: {
      args: string[];
      env?: NodeJS.ProcessEnv;
      config?: unknown;
      mode?: number;
      file?: string;
    } = { args: [] };
    const adapter = createClaudeCliAdapter((command, args, options) => {
      seen.args = args;
      seen.env = options.env;
      const at = args.indexOf('--mcp-config');
      if (at >= 0) {
        seen.file = args[at + 1];
        seen.config = JSON.parse(readFileSync(seen.file, 'utf8'));
        seen.mode = statSync(seen.file).mode & 0o777;
      }
      return spawn(command, args, options);
    });
    return { adapter, seen };
  }

  it('passes only granted servers in a 0600 file, never on argv, and removes it', async () => {
    vi.stubEnv('CREWFLOOR_CLI_DOCS_REF', 'cli-docs-secret');
    const { adapter, seen } = capture();
    await adapter.run(agentRun('Fixture only'), context(true).ctx);
    expect(seen.args).toContain('--strict-mcp-config');
    expect(seen.config).toEqual({
      mcpServers: {
        docs: {
          type: 'stdio',
          command: 'docs-mcp',
          args: [],
          env: { DOCS_TOKEN: 'cli-docs-secret' },
        },
      },
    });
    expect(seen.mode).toBe(0o600);
    expect(seen.args.join(' ')).not.toContain('cli-docs-secret');
    await expect(fs.access(seen.file!)).rejects.toThrow();
    vi.unstubAllEnvs();
  });

  it("adds the loaded plugins' MCP servers to the file and keeps strict mode (#159)", async () => {
    vi.stubEnv('CREWFLOOR_CLI_DOCS_REF', 'cli-docs-secret');
    vi.stubEnv('CREWFLOOR_CLI_PLUGIN_KEY', 'cli-plugin-secret');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-cli-plugin-'));
    await fs.writeFile(
      path.join(dir, '.mcp.json'),
      JSON.stringify({ store: { command: 'store', env: { KEY: '${CREWFLOOR_CLI_PLUGIN_KEY}' } } }),
    );
    const { adapter, seen } = capture();
    const { ctx, events } = context(true);
    await adapter.run(
      { ...agentRun('Fixture only'), plugins: [{ name: 'notes', path: dir }] },
      ctx,
    );
    expect(seen.args).toContain('--strict-mcp-config');
    expect(seen.config).toMatchObject({
      mcpServers: {
        docs: { command: 'docs-mcp' },
        plugin_notes_store: { type: 'stdio', command: 'store', env: { KEY: 'cli-plugin-secret' } },
      },
    });
    expect(seen.mode).toBe(0o600);
    expect(seen.args.join(' ')).not.toContain('cli-plugin-secret');
    expect(JSON.stringify(events)).not.toContain('cli-plugin-secret');
    await fs.rm(dir, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  it('keeps provider MCP config for launches without an agent', async () => {
    const { adapter, seen } = capture();
    await adapter.run(input, context(true).ctx);
    expect(seen.args).not.toContain('--mcp-config');
    expect(seen.args).not.toContain('--strict-mcp-config');
  });

  it('denies an ungranted MCP tool without asking and records an error event', async () => {
    vi.stubEnv('CREWFLOOR_CLI_DOCS_REF', 'cli-docs-secret');
    const { events, ctx } = context(true);
    await expect(capture().adapter.run(agentRun('TOOL mcp__docs__delete'), ctx)).rejects.toThrow(
      'Fixture failure',
    );
    expect(ctx.approve).not.toHaveBeenCalled();
    expect(events.filter((e) => e.type === 'error').map((e) => e.data.message)).toEqual([
      'MCP tool not granted: mcp__docs__delete',
    ]);
    const granted = context(true);
    await capture().adapter.run(agentRun('TOOL mcp__docs__search'), granted.ctx);
    expect(granted.ctx.approve).toHaveBeenCalledOnce();
    vi.unstubAllEnvs();
  });

  it('loads each effective host plugin with --plugin-dir and lets only its MCP tools through', async () => {
    vi.stubEnv('CREWFLOOR_CLI_DOCS_REF', 'cli-docs-secret');
    const plugins = [
      { name: 'notes', path: '/host/.claude/plugins/cache/m/notes/1.0.0' },
      { name: 'review', path: '/host/.claude/plugins/cache/m/review/2.0.0' },
    ];
    const { adapter, seen } = capture();
    await adapter.run({ ...agentRun('Fixture only'), plugins }, context(true).ctx);
    expect(seen.args.slice(-4)).toEqual([
      '--plugin-dir',
      plugins[0].path,
      '--plugin-dir',
      plugins[1].path,
    ]);
    const granted = context(true);
    await capture().adapter.run(
      { ...agentRun('TOOL mcp__plugin_notes_store__save'), plugins },
      granted.ctx,
    );
    expect(granted.ctx.approve).toHaveBeenCalledOnce();
    const { events, ctx } = context(true);
    await expect(
      capture().adapter.run({ ...agentRun('TOOL mcp__plugin_other_store__save'), plugins }, ctx),
    ).rejects.toThrow('Fixture failure');
    expect(events.filter((e) => e.type === 'error').map((e) => e.data.message)).toEqual([
      'MCP tool not granted: mcp__plugin_other_store__save',
    ]);
    const plain = capture();
    await plain.adapter.run(agentRun('Fixture only'), context(true).ctx);
    expect(plain.seen.args).not.toContain('--plugin-dir');
    vi.unstubAllEnvs();
  });

  it('drops trimmed tools with one --disallowedTools value and sets the tool search mode', async () => {
    vi.stubEnv('CREWFLOOR_CLI_DOCS_REF', 'cli-docs-secret');
    const { adapter, seen } = capture();
    const disallowedTools = ['Bash', 'WebFetch', 'WebSearch'];
    await adapter.run(
      { ...agentRun('Fixture only'), disallowedTools, toolSearch: 'auto' },
      context(true).ctx,
    );
    const at = seen.args.indexOf('--disallowedTools');
    expect(seen.args[at + 1]).toBe('Bash,WebFetch,WebSearch');
    expect(seen.env?.ENABLE_TOOL_SEARCH).toBe('auto');
    for (const [mode, value] of [
      ['on', 'true'],
      ['off', 'false'],
    ] as const) {
      const run = capture();
      await run.adapter.run({ ...agentRun('Fixture only'), toolSearch: mode }, context(true).ctx);
      expect(run.seen.env?.ENABLE_TOOL_SEARCH).toBe(value);
      expect(run.seen.args).not.toContain('--disallowedTools');
    }
    vi.unstubAllEnvs();
  });

  it('leaves the question tool out of an unattended run (#109)', async () => {
    vi.stubEnv('CREWFLOOR_CLI_DOCS_REF', 'cli-docs-secret');
    const { adapter, seen } = capture();
    await adapter.run(
      { ...agentRun('Fixture only'), disallowedTools: ['WebFetch'], unattended: true },
      context(true).ctx,
    );
    const at = seen.args.indexOf('--disallowedTools');
    expect(seen.args[at + 1]).toBe('WebFetch,AskUserQuestion');
    // #111: nothing waits on prompts; auto mode only when the workflow asks for it.
    const flag = (args: string[], name: string) => args[args.indexOf(name) + 1];
    expect(flag(seen.args, '--permission-prompts')).toBe('none');
    expect(flag(seen.args, '--permission-mode')).toBe('default');
    const auto = capture();
    await auto.adapter.run(
      { ...agentRun('Fixture only'), unattended: true, autoReview: true },
      context(true).ctx,
    );
    expect(flag(auto.seen.args, '--permission-mode')).toBe('auto');
    const attended = capture();
    await attended.adapter.run(agentRun('Fixture only'), context(true).ctx);
    expect(attended.seen.args).not.toContain('--permission-prompts');
    vi.unstubAllEnvs();
  });

  it('passes the agent Bash allow rules as one --allowedTools value (#26)', async () => {
    vi.stubEnv('CREWFLOOR_CLI_DOCS_REF', 'cli-docs-secret');
    const { adapter, seen } = capture();
    const allowedTools = ['Bash(git diff:*)', 'Bash(pnpm test:*)'];
    await adapter.run({ ...agentRun('Fixture only'), allowedTools }, context(true).ctx);
    const at = seen.args.indexOf('--allowedTools');
    expect(seen.args[at + 1]).toBe('Bash(git diff:*),Bash(pnpm test:*)');
    const plain = capture();
    await plain.adapter.run(agentRun('Fixture only'), context(true).ctx);
    expect(plain.seen.args).not.toContain('--allowedTools');
    vi.unstubAllEnvs();
  });

  it('fails before spawning when an MCP env ref is missing', async () => {
    vi.stubEnv('CREWFLOOR_CLI_DOCS_REF', '');
    const { adapter, seen } = capture();
    await expect(adapter.run(agentRun('Fixture only'), context(true).ctx)).rejects.toThrow(
      'MCP server "docs" needs CREWFLOOR_CLI_DOCS_REF, which is not set on this host',
    );
    expect(seen.args).toEqual([]);
    vi.unstubAllEnvs();
  });

  it('never resolves a control-plane secret as an MCP ref', async () => {
    vi.stubEnv('RUNNER_TOKEN', 'runner-secret');
    const server = { ...docs, envRefs: { TOKEN: 'RUNNER_TOKEN' } };
    await expect(
      createClaudeCliAdapter().run({ ...input, mcpServers: [server] }, context(true).ctx),
    ).rejects.toThrow('needs RUNNER_TOKEN');
    vi.unstubAllEnvs();
  });
});
