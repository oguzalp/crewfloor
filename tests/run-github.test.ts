import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { generateKeyPairSync } from 'node:crypto';
import { promisify } from 'node:util';
import type { CredentialCarrier } from '../packages/shared/src/index';
import { withRunEnv } from '../apps/runner/src/config';
import { gitConfigEnv, RUN_PERMISSIONS, startRunGithub } from '../apps/runner/src/run-github';

const exec = promisify(execFile);
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const REF = 'CREWFLOOR_TEST_RUN_APP_KEY';
const app: CredentialCarrier = { name: 'App', credentialRef: REF, kind: 'github_app', appId: '9' };

type Call = { method: string; path: string; auth: string | null; body: unknown };
const fakeGithub = (failIdentity = false) => {
  const calls: Call[] = [];
  let n = 0;
  const request = (async (url: string, init: RequestInit) => {
    const method = init.method ?? 'GET';
    const path = url.replace('https://api.github.com', '');
    const auth = new Headers(init.headers).get('authorization');
    calls.push({ method, path, auth, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const json = (status: number, body: unknown) =>
      new Response(status === 204 ? null : JSON.stringify(body), { status });
    if (path === '/repos/acme/web/installation') return json(200, { id: 3 });
    if (path === '/app/installations/3/access_tokens')
      return json(201, { token: `ghs_run${++n}`, expires_at: '2099-01-01T00:00:00Z' });
    if (path === '/app') return json(200, { slug: 'crewfloor' });
    if (path === '/users/crewfloor%5Bbot%5D')
      return failIdentity ? json(500, { message: 'boom' }) : json(200, { id: 4242 });
    if (path === '/installation/token') return json(204, null);
    return json(404, { message: 'Not Found' });
  }) as unknown as typeof fetch;
  return { calls, request };
};
const exists = (p: string) =>
  fs.access(p).then(
    () => true,
    () => false,
  );
/** The helper path: the value after the empty reset of github.com helpers. */
const credentialHelper = (env: Record<string, string | null>) => {
  const i = Number(env.GIT_CONFIG_COUNT) - 3;
  return env[`GIT_CONFIG_VALUE_${i}`] as string;
};

beforeAll(() => {
  process.env[REF] = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
});
afterAll(() => {
  delete process.env[REF];
});

describe('#8b run GitHub token', () => {
  it('gives the run its own token, the bot identity and no host token', async () => {
    const { calls, request } = fakeGithub();
    const run = await startRunGithub(app, 'acme/web', request);
    try {
      expect(calls[1].body).toEqual({ repositories: ['web'], permissions: RUN_PERMISSIONS });
      expect(run.env).toMatchObject({
        GH_TOKEN: 'ghs_run1',
        GITHUB_TOKEN: 'ghs_run1',
        GH_ENTERPRISE_TOKEN: null,
        GIT_AUTHOR_NAME: 'crewfloor[bot]',
        GIT_AUTHOR_EMAIL: '4242+crewfloor[bot]@users.noreply.github.com',
        GIT_COMMITTER_NAME: 'crewfloor[bot]',
      });
      expect(calls.find((c) => c.path.startsWith('/users/'))?.auth).toBe('Bearer ghs_run1');
      const helper = credentialHelper(run.env);
      expect((await fs.stat(helper)).mode & 0o777).toBe(0o700);
    } finally {
      await run.close();
    }
  });

  it('git takes github.com credentials from the run helper only', async () => {
    const { request } = fakeGithub();
    const run = await startRunGithub(app, 'acme/web', request);
    try {
      const env = withRunEnv({ ...process.env, GIT_CONFIG_COUNT: '0' }, { runEnv: run.env });
      const child = exec('git', ['credential', 'fill'], { env });
      child.child.stdin?.end('protocol=https\nhost=github.com\n\n');
      const { stdout } = await child;
      expect(stdout).toContain('username=x-access-token');
      expect(stdout).toContain('password=ghs_run1');
    } finally {
      await run.close();
    }
  });

  it('writes a new token into the file on refresh and revokes every token on close', async () => {
    const { calls, request } = fakeGithub();
    const run = await startRunGithub(app, 'acme/web', request, 30);
    const helper = credentialHelper(run.env);
    const tokenFile = helper.replace(/credential-helper$/, 'token');
    const refreshed = async () => {
      for (let i = 0; i < 100; i++) {
        const token = await fs.readFile(tokenFile, 'utf8');
        if (token !== 'ghs_run1') return token;
        await new Promise((r) => setTimeout(r, 20));
      }
      return 'ghs_run1';
    };
    expect(await refreshed()).toMatch(/^ghs_run\d+$/);
    expect(await fs.readFile(tokenFile, 'utf8')).not.toBe('ghs_run1');
    expect((await fs.stat(tokenFile)).mode & 0o777).toBe(0o600);
    await run.close();
    const revoked = calls.filter((c) => c.method === 'DELETE').map((c) => c.auth);
    expect(revoked).toContain('Bearer ghs_run1');
    expect(revoked.length).toBeGreaterThanOrEqual(2);
    expect(await exists(helper)).toBe(false);
  });

  it('revokes the token and leaves nothing behind when start fails', async () => {
    const { calls, request } = fakeGithub(true);
    await expect(startRunGithub(app, 'acme/web', request)).rejects.toThrow(/GitHub 500/);
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.auth)).toEqual([
      'Bearer ghs_run1',
    ]);
  });
});

describe('#8b child environment', () => {
  it('appends git config after the host entries', () => {
    expect(gitConfigEnv('/h', { GIT_CONFIG_COUNT: '2' })).toMatchObject({
      GIT_CONFIG_COUNT: '6',
      GIT_CONFIG_KEY_2: 'credential.https://github.com.helper',
      GIT_CONFIG_VALUE_2: '',
      GIT_CONFIG_VALUE_3: '/h',
      GIT_CONFIG_KEY_4: 'url.https://github.com/.insteadOf',
    });
  });

  it('sets and removes the run variables', () => {
    const env = withRunEnv(
      { GITHUB_TOKEN: 'ghp_host', KEEP: '1' },
      {
        runEnv: { GITHUB_TOKEN: null, GH_TOKEN: 'ghs_x' },
      },
    );
    expect(env).toEqual({ KEEP: '1', GH_TOKEN: 'ghs_x' });
  });
});
