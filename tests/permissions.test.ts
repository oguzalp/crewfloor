import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createClaudeCliAdapter } from '../apps/runner/src/claude';
import { codexAdapter } from '../apps/runner/src/codex';
import { connectionStatus, providerEnvironment, runnerConfig } from '../apps/runner/src/config';
import { withPermissions } from '../apps/runner/src/permissions';
import {
  classifyRequest,
  decide,
  rememberable,
  requestPreview,
  defaultPermissions,
  type AdapterContext,
  type Permissions,
  type RunInput,
} from '../packages/shared/src/index';

describe('merge and push behind other spellings', () => {
  const kind = (command: string) => classifyRequest({ toolName: 'Bash', input: { command } });
  it.each([
    'gh pr merge 1',
    'gh -R a/b pr merge 1',
    'gh pr -R a/b merge 1',
    'gh pr --repo=a/b merge 1',
    'gh pr \\\n merge 1',
  ])('%s is a merge', (command) => expect(kind(command)).toContain('merge'));
  it.each(['gh pr view merge', 'gh pr list', 'git merge-base a b', 'echo gh'])(
    '%s is not a merge',
    (command) => expect(kind(command)).not.toContain('merge'),
  );
  it.each(['git \\\npush origin main', 'git push origin ma""in', "git p''ush origin main"])(
    '%s never reaches the default branch',
    (command) =>
      expect(decide(all('allow'), { toolName: 'Bash', input: { command } }).decision).toBe('deny'),
  );
});

const all = (level: 'allow' | 'ask' | 'deny'): Permissions => ({
  read: level,
  write: level,
  bash: level,
  push: level,
  merge: level,
  external: level,
});
// Request shapes as the adapters pass them to context.approve.
const claude = (toolName: string, input: Record<string, unknown> = {}) => ({
  toolName,
  input,
  toolUseId: 'tool-1',
});
const bash = (command: string) => claude('Bash', { command });
const codexCommand = (command: string, extra: Record<string, unknown> = {}) => ({
  method: 'item/commandExecution/requestApproval',
  threadId: 'root',
  turnId: 'turn-1',
  itemId: 'item-1',
  command,
  ...extra,
});
const codexFileChange = {
  method: 'item/fileChange/requestApproval',
  threadId: 'root',
  turnId: 'turn-1',
  itemId: 'item-2',
};

describe('permission classifier', () => {
  it.each([
    [claude('Read'), ['read']],
    [claude('Glob'), ['read']],
    [claude('Grep'), ['read']],
    [claude('Edit'), ['write']],
    [claude('Write'), ['write']],
    [claude('NotebookEdit'), ['write']],
    [bash('pnpm test'), ['bash']],
    [bash('git commit -m x && git push origin feature'), ['bash', 'push']],
    [bash('git -C /repo push'), ['bash', 'push']],
    [bash('gh pr merge 12 --squash'), ['bash', 'merge']],
    [bash('gh api -X PUT repos/o/r/pulls/12/merge'), ['bash', 'merge']],
    [bash('git log --grep push'), ['bash']],
    [claude('WebFetch'), ['external']],
    [claude('WebSearch'), ['external']],
    [claude('mcp__github__create_issue'), ['external']],
    [claude('TodoWrite'), []],
    [codexCommand('pnpm test'), ['bash']],
    [codexCommand("bash -lc 'git push origin feature'"), ['bash', 'push']],
    [codexCommand('gh pr merge 3'), ['bash', 'merge']],
    [
      codexCommand('curl x', { networkApprovalContext: { host: 'x', protocol: 'https' } }),
      ['external'],
    ],
    [codexFileChange, ['write']],
    [{ method: 'item/tool/requestUserInput' }, []],
  ])('classifies %j', (request, expected) => {
    expect(classifyRequest(request)).toEqual(expected);
  });
});

describe('decide()', () => {
  it('follows the agent permission per category', () => {
    expect(decide(defaultPermissions, claude('Read'))).toEqual({ decision: 'allow' });
    expect(decide(defaultPermissions, bash('ls'))).toEqual({ decision: 'ask' });
    expect(decide(defaultPermissions, codexCommand('git push origin feature'))).toMatchObject({
      decision: 'deny',
      reason: expect.stringContaining('push'),
    });
    expect(decide({ ...defaultPermissions, external: 'deny' }, claude('mcp__x__y')).decision).toBe(
      'deny',
    );
  });

  it('never lets a run check out or move the default branch (#43)', () => {
    const p = all('allow');
    for (const command of [
      'git checkout main',
      'git switch master',
      'git checkout -B main',
      'git switch -c main',
      'git -C /wt checkout main',
      'pnpm test && git checkout main',
      'git branch -f main HEAD~1',
      'git branch -D main',
      'git branch -M main',
      'git branch -m old main',
      'git update-ref refs/heads/main HEAD',
    ])
      expect(decide(p, bash(command)), command).toMatchObject({
        decision: 'deny',
        reason: expect.stringContaining('own branch'),
      });
    for (const command of [
      'git checkout main -- src/a.ts',
      'git checkout -b feature main',
      'git switch -c alp-127 origin/main',
      'git branch feature main',
      'git branch -f feature main',
      'git diff main',
      'git log main..HEAD',
      'git rebase main',
      'git checkout crewfloor/123',
    ])
      expect(decide(p, bash(command)).decision, command).toBe('allow');
  });

  it('takes the strictest category of a compound command', () => {
    const p = { ...all('allow'), merge: 'deny' as const };
    expect(decide(p, bash('git push origin feature && gh pr merge 1')).decision).toBe('deny');
    expect(decide({ ...all('allow'), push: 'ask' }, bash('git push origin f')).decision).toBe(
      'ask',
    );
  });

  it('asks for unknown requests and for launches without an agent', () => {
    expect(decide(all('deny'), claude('TodoWrite')).decision).toBe('ask');
    expect(decide(undefined, claude('Read')).decision).toBe('ask');
    expect(decide(null, codexFileChange).decision).toBe('ask');
  });

  it.each([
    'git push --force origin feature',
    'git push -f',
    'git push --force-with-lease origin feature',
    'git push origin +feature',
    'git push origin main',
    'git push -u origin HEAD:master',
    'git push origin HEAD:refs/heads/main',
    'git push --all origin',
    'git commit --no-verify -m x',
    'git push --no-verify origin feature',
    "cd repo && bash -lc 'git push origin main'",
  ])('always denies %s even when every category is allowed', (command) => {
    for (const request of [bash(command), codexCommand(command)])
      expect(decide(all('allow'), request)).toMatchObject({
        decision: 'deny',
        reason: expect.stringMatching(/never allowed/),
      });
  });

  it('still lets an allowed push reach a feature branch', () => {
    for (const command of [
      'git push',
      'git push -u origin crewfloor/run-1',
      'git push origin HEAD',
    ])
      expect(decide(all('allow'), bash(command)).decision).toBe('allow');
  });
});

describe('runner permission wrapper on provider fixtures (no provider calls)', () => {
  const originalClaude = runnerConfig.claude;
  const originalCodex = runnerConfig.codex;
  beforeAll(async () => {
    runnerConfig.claude = fileURLToPath(new URL('./fixtures/claude-cli.mjs', import.meta.url));
    runnerConfig.codex = fileURLToPath(new URL('./fixtures/codex-protocol.mjs', import.meta.url));
    await fs.chmod(runnerConfig.codex, 0o755);
    await fs.mkdir('/tmp/fixture', { recursive: true });
  });
  afterAll(() => {
    runnerConfig.claude = originalClaude;
    runnerConfig.codex = originalCodex;
  });

  function gated(permissions: Permissions | undefined, inboxAnswer = true) {
    const events: { type: string; data: any }[] = [];
    const inbox = vi.fn(async () => inboxAnswer);
    const ctx = withPermissions(permissions, {
      signal: new AbortController().signal,
      approve: inbox,
      emit: async (type, data) => {
        events.push({ type, data });
      },
    } satisfies AdapterContext);
    return { ctx, inbox, events };
  }
  const claudeInput: RunInput = {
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
  const codexInput = (prompt: string): RunInput => ({
    ...claudeInput,
    provider: 'codex',
    prompt,
    path: path.resolve('tests'),
  });
  const codexReply = (events: { type: string; data: any }[]) =>
    events.filter((e) => e.type === 'message').map((e) => e.data.text);

  it('Claude: allow answers without the inbox, deny answers deny with a reason, ask uses the inbox', async () => {
    const allowed = gated({ ...defaultPermissions, write: 'allow' });
    await createClaudeCliAdapter().run(claudeInput, allowed.ctx);
    expect(allowed.inbox).not.toHaveBeenCalled();

    const denied = gated({ ...defaultPermissions, write: 'deny' });
    await expect(createClaudeCliAdapter().run(claudeInput, denied.ctx)).rejects.toThrow(
      'Fixture failure',
    );
    expect(denied.inbox).not.toHaveBeenCalled();
    expect(denied.events).toContainEqual({
      type: 'error',
      data: { message: expect.stringContaining('deny write'), toolName: 'Write' },
    });

    const asked = gated({ ...defaultPermissions, write: 'ask' });
    await createClaudeCliAdapter().run(claudeInput, asked.ctx);
    expect(asked.inbox).toHaveBeenCalledWith(expect.objectContaining({ toolName: 'Write' }));
  });

  it.each([
    ['bash allow', { bash: 'allow' }, 'approval', 'accept', false],
    ['bash deny', { bash: 'deny' }, 'approval', 'decline', false],
    ['bash ask', { bash: 'ask' }, 'approval', 'accept', true],
    [
      'file change deny',
      { write: 'deny' },
      `approval ${JSON.stringify({ method: 'item/fileChange/requestApproval', params: { itemId: 'i' } })}`,
      'decline',
      false,
    ],
    [
      'network ask',
      { external: 'ask' },
      `approval ${JSON.stringify({ params: { command: 'curl', networkApprovalContext: { host: 'h', protocol: 'https' } } })}`,
      'accept',
      true,
    ],
    [
      'force push with push allow',
      { push: 'allow', bash: 'allow' },
      `approval ${JSON.stringify({ params: { command: 'git push --force origin feature' } })}`,
      'decline',
      false,
    ],
  ] as const)('Codex: %s', async (_name, override, prompt, reply, usesInbox) => {
    const run = gated({ ...defaultPermissions, ...override });
    await codexAdapter.run(codexInput(prompt), run.ctx);
    expect(codexReply(run.events)).toEqual([reply]);
    expect(run.inbox).toHaveBeenCalledTimes(usesInbox ? 1 : 0);
  });

  it('refuses without asking once the run is cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const inbox = vi.fn(async () => true);
    const ctx = withPermissions(all('allow'), {
      signal: controller.signal,
      approve: inbox,
      emit: async () => {},
    });
    expect(await ctx.approve(claude('Read'))).toBe(false);
    expect(inbox).not.toHaveBeenCalled();
  });
});

describe('host credentials (sentinel)', () => {
  const SENTINEL = 'crewfloor-sentinel-9f8e7d6c5b4a';
  afterEach(() => vi.unstubAllEnvs());
  const connection = (kind: NonNullable<RunInput['connection']>['kind']) => ({
    name: 'Sentinel connection',
    kind,
    credentialRef: kind.endsWith('_local_login') ? null : 'CREWFLOOR_SENTINEL_KEY',
    baseUrl: null,
  });

  it('heartbeat reports configured or missing per ref, never the value', () => {
    vi.stubEnv('CREWFLOOR_SENTINEL_KEY', SENTINEL);
    vi.stubEnv('CREWFLOOR_MISSING_KEY', '');
    const status = connectionStatus([
      'CREWFLOOR_SENTINEL_KEY',
      'CREWFLOOR_MISSING_KEY',
      'not a ref',
      42,
    ]);
    expect(status).toEqual({ CREWFLOOR_SENTINEL_KEY: true, CREWFLOOR_MISSING_KEY: false });
    expect(JSON.stringify(status)).not.toContain(SENTINEL);
    expect(connectionStatus(undefined)).toEqual({});
  });

  it.each(['anthropic_key', 'openrouter_key', 'claude_local_login', 'codex_local_login'] as const)(
    'keeps control-plane variables off the %s child environment',
    (kind) => {
      vi.stubEnv('CREWFLOOR_SENTINEL_KEY', SENTINEL);
      for (const key of ['APP_TOKEN', 'RUNNER_TOKEN', 'DATABASE_URL', 'TEST_DATABASE_URL'])
        vi.stubEnv(key, 'control-plane-secret');
      const provider = kind === 'codex_local_login' ? 'codex' : 'claude';
      const env = providerEnvironment(provider, connection(kind));
      expect(Object.values(env)).not.toContain('control-plane-secret');
      if (kind.endsWith('_local_login')) return;
      expect(env.CREWFLOOR_SENTINEL_KEY).toBeUndefined();
      expect(Object.values(env).filter((x) => x === SENTINEL)).toHaveLength(1);
    },
  );

  it('names the connection, never the value, when the credential is missing', () => {
    vi.stubEnv('CREWFLOOR_SENTINEL_KEY', '');
    expect(() => providerEnvironment('claude', connection('openrouter_key'))).toThrow(
      'Connection "Sentinel connection" is not configured on this host',
    );
  });

  it('keeps the value out of runner events and logs', async () => {
    vi.stubEnv('CREWFLOOR_SENTINEL_KEY', SENTINEL);
    const log = vi.spyOn(console, 'log');
    const error = vi.spyOn(console, 'error');
    const events: unknown[] = [];
    const ctx = withPermissions(all('deny'), {
      signal: new AbortController().signal,
      approve: async () => true,
      emit: async (type, data) => {
        events.push({ type, data });
      },
    });
    await ctx.approve(bash('echo $CREWFLOOR_SENTINEL_KEY'));
    const seen = JSON.stringify([events, log.mock.calls, error.mock.calls]);
    expect(seen).not.toContain(SENTINEL);
    log.mockRestore();
    error.mockRestore();
  });
});

describe('approval card helpers', () => {
  it('previews Claude and Codex requests', () => {
    expect(
      requestPreview({ toolName: 'Bash', input: { command: 'pnpm test' }, decisionReason: 'why' }),
    ).toEqual({ kind: 'command', title: 'Bash', body: 'pnpm test', reason: 'why' });
    expect(
      requestPreview({
        toolName: 'Edit',
        input: { file_path: 'a.ts', old_string: 'x\ny', new_string: 'z' },
      }),
    ).toMatchObject({ kind: 'diff', title: 'a.ts', body: '-x\n-y\n+z' });
    expect(
      requestPreview({ toolName: 'Write', input: { file_path: 'b.ts', content: 'hi' } }),
    ).toMatchObject({ kind: 'file', title: 'b.ts', body: 'hi' });
    expect(
      requestPreview({
        method: 'item/commandExecution/requestApproval',
        command: ['ls', '-la'],
        cwd: '/w',
      }),
    ).toMatchObject({ kind: 'command', body: 'ls -la', cwd: '/w' });
    expect(requestPreview({ method: 'item/fileChange/requestApproval' }).kind).toBe('text');
    expect(requestPreview({ toolName: 'Mystery' })).toMatchObject({ kind: 'text', body: '' });
  });
  it('caps a long preview', () => {
    const body = requestPreview({ toolName: 'Bash', input: { command: 'x'.repeat(5000) } }).body;
    expect(body.length).toBeLessThan(4020);
    expect(body.endsWith('…truncated')).toBe(true);
  });
  it('never remembers push, merge or nothing', () => {
    expect(rememberable(['bash'])).toEqual(['bash']);
    expect(rememberable(['bash', 'push'])).toBeNull();
    expect(rememberable(['merge'])).toBeNull();
    expect(rememberable([])).toBeNull();
  });
});
