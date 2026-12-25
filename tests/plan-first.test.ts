import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  approvalTitle,
  decide,
  planPermissions,
  PLAN_FIRST_PROMPT,
  scheduleSchema,
  type Permissions,
} from '../packages/shared/src/index';
import { codexAdapter } from '../apps/runner/src/codex';
import { opencodePermission } from '../apps/runner/src/acp-profiles';
import { runnerConfig } from '../apps/runner/src/config';

const open: Permissions = {
  read: 'allow',
  write: 'allow',
  bash: 'allow',
  push: 'allow',
  merge: 'allow',
  external: 'allow',
};
const bash = (command: string) => ({ toolName: 'Bash', input: { command } });

describe('a run that only plans (#188)', () => {
  it('may read, asks for each command and is refused the rest', () => {
    const p = planPermissions(open);
    const said = (request: object, rules?: any) => decide(p, request as any, rules).decision;
    expect(said({ toolName: 'Read', input: { file_path: 'a.ts' } })).toBe('allow');
    expect(said(bash('git log'))).toBe('ask');
    expect(said(bash('git push origin work'))).toBe('deny');
    expect(said({ toolName: 'Write', input: { file_path: 'a.ts' } })).toBe('deny');
    expect(said({ toolName: 'WebFetch', input: { url: 'https://x.y' } })).toBe('deny');
    expect(said({ method: 'item/fileChange/requestApproval' })).toBe('deny');
    // The agent's own rules still answer.
    expect(said(bash('git log'), { allow: ['git log:*'], deny: [] })).toBe('allow');
    expect(planPermissions({ ...open, bash: 'deny' }).bash).toBe('deny');
    expect(opencodePermission(p)).toMatchObject({ edit: 'deny', bash: 'ask', webfetch: 'deny' });
  });

  it('is told to hand over a plan, and the notification holds none of it', () => {
    expect(PLAN_FIRST_PROMPT).toContain('add_deliverable');
    expect(approvalTitle({ kind: 'plan', title: 's3cret', name: 's3cret' }, 'Ada')).toBe(
      'Ada has a plan ready for you',
    );
  });

  it('is not for schedules', () => {
    const launch = {
      projectId: '00000000-0000-4000-8000-000000000001',
      agentId: '00000000-0000-4000-8000-000000000002',
      prompt: 'x',
    };
    const schedule = { name: 'S', kind: 'cron', cron: '0 9 * * *' };
    expect(scheduleSchema.safeParse({ ...schedule, launch }).success).toBe(true);
    const planned = scheduleSchema.safeParse({
      ...schedule,
      launch: { ...launch, planFirst: true },
    });
    expect(planned.error?.issues[0]?.message).toContain('Plan first');
  });
});

describe('the Codex sandbox of a plan (#188)', () => {
  const original = runnerConfig.codex;
  beforeAll(async () => {
    runnerConfig.codex = fileURLToPath(new URL('./fixtures/codex-protocol.mjs', import.meta.url));
    await fs.chmod(runnerConfig.codex, 0o755);
  });
  afterEach(() => {
    delete process.env.FIXTURE_LOG;
  });
  afterAll(() => {
    runnerConfig.codex = original;
  });

  it.each([
    [true, 'read-only', 'readOnly'],
    [undefined, 'workspace-write', 'workspaceWrite'],
  ] as const)('planFirst %s runs in %s', async (planFirst, thread, turn) => {
    const log = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'plan-')), 'log');
    process.env.FIXTURE_LOG = log;
    await codexAdapter.run(
      {
        id: 'fixture',
        projectId: 'fixture',
        provider: 'codex',
        prompt: 'success',
        model: '',
        baseRef: 'HEAD',
        path: path.resolve('tests'),
        skillIds: [],
        skills: [],
        ...(planFirst ? { planFirst } : { sessionId: 'root' }),
      },
      { signal: new AbortController().signal, approve: async () => false, emit: async () => {} },
    );
    const calls = (await fs.readFile(log, 'utf8'))
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x));
    const params = (method: string) => calls.find((c) => c.method === method)?.params;
    expect(params(planFirst ? 'thread/start' : 'thread/resume').sandbox).toBe(thread);
    expect(params('turn/start').sandboxPolicy.type).toBe(turn);
  });
});
