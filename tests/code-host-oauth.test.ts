import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto, { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { CredentialCarrier, OauthProvider } from '../packages/shared/src/index';

const BASE = 'https://git.acme.io';
type Call = { url: string; headers: Headers; form: Record<string, string> };

/** #77: GitLab and Bitbucket sign-ins; hand-written replies in the documented shapes. */
describe('#77 code hosts with an OAuth sign-in', () => {
  let state: string;
  let oauth: typeof import('../apps/runner/src/oauth');
  let codeHostToken: typeof import('../apps/runner/src/code-host/token').codeHostToken;
  let codeHostFor: typeof import('../apps/runner/src/code-host/resolve').codeHostFor;
  let testConnection: typeof import('../apps/runner/src/connection-test').testConnection;
  beforeAll(async () => {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    vi.stubEnv('CREWFLOOR_RUNNER_KEY', JSON.stringify(privateKey.export({ format: 'jwk' })));
    for (const name of ['GITLAB', 'BITBUCKET']) {
      vi.stubEnv(`${name}_OAUTH_CLIENT_ID`, 'client-1');
      vi.stubEnv(`${name}_OAUTH_CLIENT_SECRET`, 'client-sentinel');
    }
    oauth = await import('../apps/runner/src/oauth');
    ({ codeHostToken } = await import('../apps/runner/src/code-host/token'));
    ({ codeHostFor } = await import('../apps/runner/src/code-host/resolve'));
    ({ testConnection } = await import('../apps/runner/src/connection-test'));
    const { runnerConfig } = await import('../apps/runner/src/config');
    state = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-host-oauth-'));
    vi.spyOn(runnerConfig, 'state', 'get').mockReturnValue(state);
  });
  beforeEach(() => vi.stubEnv('GITLAB_OAUTH_BASE_URL', `${BASE}/`));
  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await fs.rm(state, { recursive: true, force: true });
  });

  /** Token replies `t-1`, `t-2`…; the first expires at once, so its next use refreshes. */
  const server = (me: unknown) => {
    const calls: Call[] = [];
    let n = 0;
    const request = (async (url: string, init: RequestInit) => {
      const form = Object.fromEntries(new URLSearchParams(String(init.body ?? '')));
      calls.push({ url, headers: new Headers(init.headers), form });
      if (!form.grant_type) return Response.json(url.endsWith('/user') ? me : { values: [] });
      n++;
      return Response.json({
        access_token: `t-${n}`,
        refresh_token: `r-${n}`,
        expires_in: n === 1 ? 60 : 7200,
      });
    }) as unknown as typeof fetch;
    return { calls, request };
  };
  const signIn = async (provider: OauthProvider, request: typeof fetch) => {
    const redirectUri = `https://crewfloor.example.com/api/v1/oauth/callback/${provider}`;
    const attemptId = randomUUID();
    const started = await oauth.startOauth({ attemptId, provider, redirectUri });
    if ('error' in started) throw new Error(started.error);
    const command = { attemptId, provider, redirectUri, code: 'code-1' };
    const result = await oauth.exchangeOauth(command, request);
    if ('error' in result) throw new Error(result.error);
    const connection: CredentialCarrier = {
      name: 'Host',
      credentialRef: null,
      credentialSource: 'oauth',
      sealed: result.sealed,
      keyId: result.keyId,
      baseUrl: result.baseUrl,
    };
    return { started, result, connection };
  };

  it('GitLab: signs in on the configured server, refreshes for a merge and sends Bearer', async () => {
    const { calls, request } = server({ username: 'crew' });
    const { started, result, connection } = await signIn('gitlab', request);
    const url = new URL(started.authorizeUrl);
    expect(url.origin + url.pathname).toBe(`${BASE}/oauth/authorize`);
    expect(url.searchParams.get('scope')).toBe('api write_repository');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(started.baseUrl).toBe(BASE);
    expect(result).toMatchObject({ accountLabel: '@crew', baseUrl: BASE });
    expect(calls[0].form.code_verifier).toBeTruthy();

    const target = { host: 'gitlab' as const, owner: 'grp', repo: 'app', baseUrl: BASE };
    const token = await codeHostToken({ ...target, connection }, { metadata: 'read' }, request);
    expect(token).toBe('Bearer t-2');
    await codeHostFor({ ...target, connection }, token, request)
      .pull(7)
      .catch(() => undefined);
    const last = calls.at(-1)!;
    expect(last.url).toContain(`${BASE}/api/v4/projects/grp%2Fapp/merge_requests/7`);
    expect(last.headers.get('authorization')).toBe('Bearer t-2');
    expect(last.headers.has('private-token')).toBe(false);
    // The token is for this server only.
    expect(() =>
      codeHostFor({ ...target, baseUrl: 'https://gitlab.com', connection }, token, request),
    ).toThrow(/is for https:\/\/git\.acme\.io/);

    await oauth.revokeOauth(connection, request);
    expect(calls.at(-1)).toMatchObject({ url: `${BASE}/oauth/revoke`, form: { token: 't-2' } });
    expect(calls.every((c) => c.url.startsWith(BASE))).toBe(true);
  });

  it('GitLab: a changed server address sends nothing and asks to reconnect', async () => {
    const { calls, request } = server({ username: 'crew' });
    const { connection } = await signIn('gitlab', request);
    const before = calls.length;
    vi.stubEnv('GITLAB_OAUTH_BASE_URL', 'https://other.example.com');
    await expect(oauth.revokeOauth(connection, request)).rejects.toThrow(
      `is for ${BASE}, not GITLAB_OAUTH_BASE_URL`,
    );
    expect(calls).toHaveLength(before);
    vi.stubEnv('GITLAB_OAUTH_BASE_URL', 'http://git.acme.io');
    const redirectUri = 'https://crewfloor.example.com/api/v1/oauth/callback/gitlab';
    expect(
      await oauth.startOauth({ attemptId: randomUUID(), provider: 'gitlab', redirectUri }),
    ).toEqual({ error: expect.stringContaining('must be an https URL') });
  });

  it('Bitbucket: signs in with Basic auth and no scope, refreshes and tests with Bearer', async () => {
    const { calls, request } = server({ display_name: 'Crew' });
    const { started, result, connection } = await signIn('bitbucket', request);
    const url = new URL(started.authorizeUrl);
    expect(url.origin + url.pathname).toBe('https://bitbucket.org/site/oauth2/authorize');
    expect(url.searchParams.has('scope')).toBe(false);
    expect(url.searchParams.has('code_challenge')).toBe(false);
    expect(result).toMatchObject({ accountLabel: 'Crew', baseUrl: null });
    const [exchange] = calls;
    expect(exchange.url).toBe('https://bitbucket.org/site/oauth2/access_token');
    expect(exchange.headers.get('content-type')).toBe('application/x-www-form-urlencoded');
    expect(exchange.headers.get('authorization')).toBe(
      `Basic ${Buffer.from('client-1:client-sentinel').toString('base64')}`,
    );
    expect(exchange.form).not.toHaveProperty('client_secret');

    const tested = await testConnection(
      {
        ...connection,
        connectionId: randomUUID(),
        kind: 'bitbucket_token',
        baseUrl: null,
        jira: null,
      },
      request,
    );
    expect(tested.error).toBeNull();
    expect(calls.at(-2)!.form).toEqual({ grant_type: 'refresh_token', refresh_token: 'r-1' });
    expect(calls.at(-1)!.headers.get('authorization')).toBe('Bearer t-2');
  });

  it("merges with the host's gh sign-in when it has no GITHUB_TOKEN, and only by default", async () => {
    const bin = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-gh-'));
    const gh = (script: string) =>
      fs.writeFile(path.join(bin, 'gh'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    const connection = { name: 'Host GITHUB_TOKEN', credentialRef: 'GITHUB_TOKEN' };
    const token = (over: object = {}) =>
      codeHostToken(
        {
          host: 'github',
          owner: 'acme',
          repo: 'app',
          connection: { ...connection, sealed: null, keyId: null, ...over } as CredentialCarrier,
        },
        {},
      );
    try {
      vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
      vi.stubEnv('GITHUB_TOKEN', '');
      await gh('[ "$*" = "auth token --hostname github.com" ] && echo gh-sentinel');
      expect(await token()).toBe('gh-sentinel');
      // A connection that somebody added says so when its variable is missing.
      await expect(token({ kind: 'github_token', name: 'Mine' })).rejects.toThrow(
        'Connection "Mine" is not configured on this host',
      );
      await gh('echo secret-part >&2; exit 1');
      const error = await token().catch((e: Error) => e.message);
      expect(error).toContain('gh auth login');
      expect(error).not.toContain('secret-part');
      vi.stubEnv('GITHUB_TOKEN', 'env-sentinel');
      expect(await token()).toBe('env-sentinel');
    } finally {
      await fs.rm(bin, { recursive: true, force: true });
    }
  });
});
