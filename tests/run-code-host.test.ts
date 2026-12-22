import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import crypto, { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { sealSecret, type CredentialCarrier } from '../packages/shared/src/index';

const exec = promisify(execFile);
const BASE = 'https://git.acme.io';
const MINUTE = 60_000;

describe('#77 runs that push with a connected account', () => {
  let dir: string;
  let start: typeof import('../apps/runner/src/run-code-host').startRunCodeHost;
  let connectionSecret: typeof import('../apps/runner/src/oauth').connectionSecret;
  let withRunEnv: typeof import('../apps/runner/src/config').withRunEnv;
  let key: import('../apps/runner/src/runner-key').RunnerKey;
  beforeAll(async () => {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    vi.stubEnv('CREWFLOOR_RUNNER_KEY', JSON.stringify(privateKey.export({ format: 'jwk' })));
    vi.stubEnv('GITLAB_OAUTH_BASE_URL', BASE);
    for (const name of ['GITLAB', 'BITBUCKET']) {
      vi.stubEnv(`${name}_OAUTH_CLIENT_ID`, 'client-1');
      vi.stubEnv(`${name}_OAUTH_CLIENT_SECRET`, 'client-sentinel');
    }
    ({ startRunCodeHost: start } = await import('../apps/runner/src/run-code-host'));
    ({ connectionSecret } = await import('../apps/runner/src/oauth'));
    const config = await import('../apps/runner/src/config');
    withRunEnv = config.withRunEnv;
    key = (await import('../apps/runner/src/runner-key')).runnerKey();
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-run-host-'));
    vi.spyOn(config.runnerConfig, 'state', 'get').mockReturnValue(path.join(dir, 'state'));
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const repo = async (origin: string) => {
    const cwd = await fs.mkdtemp(path.join(dir, 'repo-'));
    await exec('git', ['init', '-q', cwd]);
    await exec('git', ['-C', cwd, 'remote', 'add', 'origin', origin]);
    return cwd;
  };
  const carrier = async (
    provider: 'gitlab' | 'bitbucket',
    minutesLeft: number,
  ): Promise<CredentialCarrier> => {
    const baseUrl = provider === 'gitlab' ? BASE : null;
    const tokens = {
      provider,
      grantId: randomUUID(),
      accessToken: 'token-0',
      refreshToken: 'refresh-0',
      expiresAt: Date.now() + minutesLeft * MINUTE,
      scopes: '',
      baseUrl,
    };
    return {
      name: 'Host',
      kind: `${provider}_token`,
      credentialRef: null,
      credentialSource: 'oauth',
      keyId: key.keyId,
      sealed: await sealSecret(JSON.stringify(tokens), key),
      baseUrl,
    };
  };
  /** Refresh replies `token-1`, `token-2`…, each good for two hours. */
  const server = () => {
    const state = { refreshes: 0 };
    const request = (async () => {
      const n = ++state.refreshes;
      return Response.json({
        access_token: `token-${n}`,
        refresh_token: `refresh-${n}`,
        expires_in: 7200,
      });
    }) as unknown as typeof fetch;
    return { state, request };
  };
  const childEnv = (env: Record<string, string | null>) =>
    withRunEnv({ ...process.env, GIT_CONFIG_COUNT: '0' }, { runEnv: env });
  const fill = async (env: Record<string, string | null>, host: string, username = '') => {
    const child = exec('git', ['credential', 'fill'], { env: childEnv(env) });
    child.child.stdin?.end(
      `protocol=https\nhost=${host}\n${username && `username=${username}\n`}\n`,
    );
    return (await child).stdout;
  };

  it('GitLab: git asks the run helper, ssh goes over https, and host tokens are gone', async () => {
    const { state, request } = server();
    const cwd = await repo('ssh://git@git.acme.io:2222/grp/sub/app.git');
    const run = (await start(await carrier('gitlab', 110), cwd, request))!;
    try {
      expect(state.refreshes).toBe(0);
      expect(run.env).toMatchObject({
        GITLAB_TOKEN: 'token-0',
        GLAB_IS_OAUTH2: 'true',
        GITLAB_HOST: BASE,
        GITLAB_ACCESS_TOKEN: null,
        OAUTH_TOKEN: null,
      });
      const out = await fill(run.env, 'git.acme.io');
      expect(out).toContain('username=oauth2\n');
      expect(out).toContain('password=token-0\n');
      const { stdout } = await exec('git', ['-C', cwd, 'remote', 'get-url', 'origin'], {
        env: childEnv(run.env),
      });
      expect(stdout.trim()).toBe(`${BASE}/grp/sub/app.git`);
      const file = run.env.GITLAB_TOKEN_FILE!;
      expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
      await run.close();
      await expect(fs.access(path.dirname(file))).rejects.toThrow();
    } finally {
      await run.close();
    }
  });

  it('Bitbucket: overrides the user name in the remote and starts with a fresh token', async () => {
    const { state, request } = server();
    const cwd = await repo('https://someone@bitbucket.org/acme/app.git');
    const run = (await start(await carrier('bitbucket', 60), cwd, request))!;
    try {
      expect(state.refreshes).toBe(1);
      expect(run.env.BITBUCKET_TOKEN).toBe('token-1');
      const out = await fill(run.env, 'bitbucket.org', 'someone');
      expect(out).toContain('username=x-token-auth\n');
      expect(out).toContain('password=token-1\n');
    } finally {
      await run.close();
    }
  });

  it("a second run keeps the first one's token, and a refresh reaches both files", async () => {
    const { state, request } = server();
    const cwd = await repo(`${BASE}/grp/app.git`);
    const connection = await carrier('gitlab', 95);
    const clock = vi.spyOn(Date, 'now');
    const now = Date.now();
    const first = (await start(connection, cwd, request))!;
    clock.mockReturnValue(now + 30 * MINUTE);
    const second = (await start(connection, cwd, request))!;
    try {
      // 65 minutes left: a lone run would refresh, which would end the first run's token.
      expect(state.refreshes).toBe(0);
      clock.mockReturnValue(now + 92 * MINUTE);
      await connectionSecret(connection, request);
      expect(state.refreshes).toBe(1);
      for (const run of [first, second])
        expect(await fs.readFile(run.env.GITLAB_TOKEN_FILE!, 'utf8')).toBe('token-1');
    } finally {
      clock.mockRestore();
      await first.close();
      await second.close();
    }
  });

  it('refreshes on its own while the run goes on', async () => {
    const { request } = server();
    const cwd = await repo(`${BASE}/grp/app.git`);
    const run = (await start(await carrier('gitlab', 100), cwd, request, 20))!;
    try {
      expect(await fs.readFile(run.env.GITLAB_TOKEN_FILE!, 'utf8')).toBe('token-0');
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 98 * MINUTE);
      try {
        await vi.waitFor(async () =>
          expect(await fs.readFile(run.env.GITLAB_TOKEN_FILE!, 'utf8')).not.toBe('token-0'),
        );
      } finally {
        clock.mockRestore();
      }
    } finally {
      await run.close();
    }
  });

  it('gives no token when origin is on another server or missing', async () => {
    const { request } = server();
    const connection = await carrier('gitlab', 110);
    for (const origin of ['https://gitlab.com/grp/app.git', 'https://github.com/a/b.git'])
      expect(await start(connection, await repo(origin), request)).toBeUndefined();
    expect(await start(connection, dir, request)).toBeUndefined();
  });
});
