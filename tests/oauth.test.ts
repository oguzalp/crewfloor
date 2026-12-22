import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto, { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sealSecret, type CredentialCarrier, type OauthTokens } from '../packages/shared/src/index';

type Oauth = typeof import('../apps/runner/src/oauth');
const redirectUri = 'https://crewfloor.example.com/api/v1/oauth/callback/linear';
type Call = { url: string; auth: string | null; form: Record<string, string> };

describe('#9 OAuth on the runner', () => {
  let oauth: Oauth, config: typeof import('../apps/runner/src/config');
  let key: import('../apps/runner/src/runner-key').RunnerKey;
  let open: typeof import('../apps/runner/src/runner-key').openSecret;
  let state: string;
  let saved: OauthTokens[] = [];
  const saver = vi.fn(async (t: OauthTokens): Promise<unknown> => saved.push(t));

  beforeAll(async () => {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    vi.stubEnv('CREWFLOOR_RUNNER_KEY', JSON.stringify(privateKey.export({ format: 'jwk' })));
    vi.stubEnv('LINEAR_OAUTH_CLIENT_ID', 'client-1');
    vi.stubEnv('LINEAR_OAUTH_CLIENT_SECRET', 'client-sentinel');
    oauth = await import('../apps/runner/src/oauth');
    config = await import('../apps/runner/src/config');
    const keys = await import('../apps/runner/src/runner-key');
    key = keys.runnerKey();
    open = keys.openSecret;
    state = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-oauth-'));
    vi.spyOn(config.runnerConfig, 'state', 'get').mockReturnValue(state);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await fs.rm(state, { recursive: true, force: true });
  });
  beforeEach(() => {
    saved = [];
    saver.mockClear();
    oauth.saveOauthTokensWith(saver);
    oauth.forgetOauthTokens();
  });

  const linear = (token: (form: Record<string, string>) => [number, unknown]) => {
    const calls: Call[] = [];
    const request = (async (url: string, init: RequestInit) => {
      const form = url.endsWith('/graphql')
        ? {}
        : Object.fromEntries(new URLSearchParams(String(init.body)));
      calls.push({ url, auth: new Headers(init.headers).get('authorization'), form });
      if (url.endsWith('/graphql'))
        return Response.json({ data: { organization: { name: 'Acme' } } });
      const [status, body] = token(form);
      return Response.json(body, { status });
    }) as unknown as typeof fetch;
    return { calls, request };
  };
  const reply = (n: number) => ({
    access_token: `access-${n}`,
    refresh_token: `refresh-${n}`,
    expires_in: 86399,
    scope: 'read write',
  });
  const carrier = async (
    expiresAt: number,
    grantId = randomUUID(),
  ): Promise<CredentialCarrier> => ({
    name: 'Linear Acme',
    credentialRef: null,
    credentialSource: 'oauth',
    keyId: key.keyId,
    sealed: await sealSecret(
      JSON.stringify({
        provider: 'linear',
        grantId,
        accessToken: 'access-0',
        refreshToken: 'refresh-0',
        expiresAt,
        scopes: 'read write',
      }),
      key,
    ),
  });
  const files = () => fs.readdir(path.join(state, 'oauth')).catch(() => [] as string[]);
  const start = async (attemptId: string) => {
    const result = await oauth.startOauth({ attemptId, provider: 'linear', redirectUri });
    if ('error' in result) throw new Error(result.error);
    return result;
  };

  it('signs in with PKCE, seals the tokens and uses the verifier once', async () => {
    const attemptId = randomUUID();
    const { authorizeUrl, state: sent } = await start(attemptId);
    const url = new URL(authorizeUrl);
    expect(url.origin + url.pathname).toBe('https://linear.app/oauth/authorize');
    const query = Object.fromEntries(url.searchParams);
    expect(query).toMatchObject({
      client_id: 'client-1',
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'read,write',
      actor: 'app',
      state: sent,
      code_challenge_method: 'S256',
    });
    const file = path.join(state, 'oauth', `attempt-${attemptId}`);
    expect((await fs.stat(file)).mode & 0o777).toBe(0o600);

    const { calls, request } = linear(() => [200, reply(1)]);
    const command = { attemptId, provider: 'linear' as const, redirectUri, code: 'code-1' };
    const result = await oauth.exchangeOauth(command, request);
    if ('error' in result) throw new Error(result.error);
    const { code_verifier, ...form } = calls[0].form;
    expect(form).toEqual({
      grant_type: 'authorization_code',
      code: 'code-1',
      redirect_uri: redirectUri,
      client_id: 'client-1',
      client_secret: 'client-sentinel',
    });
    expect(crypto.createHash('sha256').update(code_verifier).digest('base64url')).toBe(
      query.code_challenge,
    );
    expect(result).toMatchObject({ accountLabel: 'Acme', scopes: 'read write', keyId: key.keyId });
    expect(JSON.stringify(result)).not.toMatch(/access-1|refresh-1|sentinel/);
    expect(JSON.parse(open(result.sealed, key.keyId, key))).toMatchObject({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
    });
    expect(await oauth.exchangeOauth(command, request)).toEqual({
      error: expect.stringMatching(/expired or was already used/),
    });
  });

  it('reports a refused code without the provider text', async () => {
    const attemptId = randomUUID();
    await start(attemptId);
    const { request } = linear(() => [
      400,
      { error: 'invalid_request', error_description: 'client-sentinel' },
    ]);
    const command = { attemptId, provider: 'linear' as const, redirectUri, code: 'bad' };
    expect(await oauth.exchangeOauth(command, request)).toEqual({
      error: 'Linear sign-in failed: HTTP 400 invalid_request',
    });
  });

  it('uses a valid token as it is, with Bearer', async () => {
    const { calls, request } = linear(() => [500, {}]);
    const c = await carrier(Date.now() + 3600_000);
    expect(await oauth.connectionSecret(c, request)).toBe('Bearer access-0');
    expect(calls).toHaveLength(0);
    expect(() => config.resolveSecret(c)).toThrow(/OAuth sign-in, not a key/);
  });

  it('refreshes once for parallel calls and for commands that still carry the old tokens', async () => {
    const { calls, request } = linear(() => [200, reply(1)]);
    const c = await carrier(Date.now() + 60_000);
    const secrets = await Promise.all([1, 2, 3].map(() => oauth.connectionSecret(c, request)));
    expect(secrets).toEqual(Array(3).fill('Bearer access-1'));
    expect(await oauth.connectionSecret(c, request)).toBe('Bearer access-1');
    expect(calls).toHaveLength(1);
    expect(calls[0].form).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-0',
    });
    expect(saved).toHaveLength(1);
    expect((await files()).filter((f) => f.startsWith('grant-'))).toEqual([]);
  });

  it('keeps refreshed tokens across a restart when the API could not store them', async () => {
    const { calls, request } = linear(() => [200, reply(1)]);
    const c = await carrier(Date.now() - 1000);
    saver.mockRejectedValueOnce(new Error('API down'));
    expect(await oauth.connectionSecret(c, request)).toBe('Bearer access-1');
    expect(saved).toHaveLength(0);
    oauth.forgetOauthTokens();
    expect(await oauth.connectionSecret(c, request)).toBe('Bearer access-1');
    expect(calls).toHaveLength(1);
    expect(saved).toHaveLength(1);
    expect((await files()).filter((f) => f.startsWith('grant-'))).toEqual([]);
  });

  it('keeps using a token that is still valid when its refresh fails, and says to reconnect after', async () => {
    const { request } = linear(() => [400, { error: 'invalid_grant' }]);
    expect(await oauth.connectionSecret(await carrier(Date.now() + 60_000), request)).toBe(
      'Bearer access-0',
    );
    await expect(oauth.connectionSecret(await carrier(Date.now() - 1000), request)).rejects.toThrow(
      /reconnect it in Settings/,
    );
  });

  it('revokes both tokens, the newest ones, and accepts one already ended', async () => {
    const { calls, request } = linear((form) =>
      form.token_type_hint === 'access_token' ? [400, {}] : [200, {}],
    );
    await oauth.revokeOauth(await carrier(Date.now() + 3600_000), request);
    expect(calls.map((c) => [c.url, c.form.token])).toEqual([
      ['https://api.linear.app/oauth/revoke', 'refresh-0'],
      ['https://api.linear.app/oauth/revoke', 'access-0'],
    ]);
    const refused = linear(() => [400, {}]);
    await expect(
      oauth.revokeOauth(await carrier(Date.now() + 3600_000), refused.request),
    ).rejects.toThrow('Linear revoke failed: HTTP 400');
  });

  it('signs in to Asana with its scopes, keeps the refresh token and revokes that one', async () => {
    vi.stubEnv('ASANA_OAUTH_CLIENT_ID', 'client-a');
    vi.stubEnv('ASANA_OAUTH_CLIENT_SECRET', 'asana-sentinel');
    const attemptId = randomUUID();
    const started = await oauth.startOauth({ attemptId, provider: 'asana', redirectUri });
    if ('error' in started) throw new Error(started.error);
    expect(started.authorizeUrl).toMatch(/^https:\/\/app\.asana\.com\/-\/oauth_authorize\?/);
    expect(started.authorizeUrl).toContain('scope=tasks%3Aread%20tasks%3Awrite%20');
    expect(started.authorizeUrl).toContain('code_challenge_method=S256');

    const { calls, request } = linear((form) => [
      200,
      form.grant_type === 'authorization_code'
        ? { access_token: 'a-1', refresh_token: 'r-1', expires_in: 60, data: { name: 'Oguz' } }
        : { access_token: 'a-2', expires_in: 3600, data: { name: 'Oguz' } },
    ]);
    const command = { attemptId, provider: 'asana' as const, redirectUri, code: 'code-1' };
    const result = await oauth.exchangeOauth(command, request);
    if ('error' in result) throw new Error(result.error);
    expect(result).toMatchObject({ accountLabel: 'Oguz' });
    expect(calls[0].form.code_verifier).toBeTruthy();
    const c: CredentialCarrier = {
      name: 'Asana Oguz',
      credentialRef: null,
      credentialSource: 'oauth',
      keyId: result.keyId,
      sealed: result.sealed,
    };
    // Expires in a minute: refreshed; the reply has no new refresh token, so the first one stays.
    expect(await oauth.connectionSecret(c, request)).toBe('a-2');
    await oauth.revokeOauth(c, request);
    expect(calls.slice(1).map((x) => [x.url, x.form.refresh_token ?? x.form.token])).toEqual([
      ['https://app.asana.com/-/oauth_token', 'r-1'],
      ['https://app.asana.com/-/oauth_revoke', 'r-1'],
    ]);
  });

  it('signs in to Notion with Basic auth and no PKCE; a token without expiry is used as it is', async () => {
    vi.stubEnv('NOTION_OAUTH_CLIENT_ID', 'client-n');
    vi.stubEnv('NOTION_OAUTH_CLIENT_SECRET', 'notion-sentinel');
    const attemptId = randomUUID();
    const started = await oauth.startOauth({ attemptId, provider: 'notion', redirectUri });
    if ('error' in started) throw new Error(started.error);
    const url = new URL(started.authorizeUrl);
    expect(url.origin + url.pathname).toBe('https://api.notion.com/v1/oauth/authorize');
    expect(url.searchParams.get('owner')).toBe('user');
    expect(url.searchParams.has('code_challenge')).toBe(false);

    const calls: { url: string; headers: Headers; body: unknown }[] = [];
    let refuse = false;
    const request = (async (to: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      calls.push({ url: to, headers: new Headers(init.headers), body });
      return refuse
        ? Response.json(
            { object: 'error', code: 'invalid_grant', message: 'notion-sentinel' },
            { status: 400 },
          )
        : Response.json({ access_token: 'n-1', refresh_token: 'nr-1', workspace_name: 'Acme HQ' });
    }) as unknown as typeof fetch;
    const command = { attemptId, provider: 'notion' as const, redirectUri, code: 'code-1' };
    const result = await oauth.exchangeOauth(command, request);
    if ('error' in result) throw new Error(result.error);
    expect(result).toMatchObject({ accountLabel: 'Acme HQ', expiresAt: null });
    expect(calls[0].url).toBe('https://api.notion.com/v1/oauth/token');
    expect(calls[0].headers.get('authorization')).toBe(
      `Basic ${Buffer.from('client-n:notion-sentinel').toString('base64')}`,
    );
    expect(calls[0].body).toEqual({
      grant_type: 'authorization_code',
      code: 'code-1',
      redirect_uri: redirectUri,
    });
    const c: CredentialCarrier = {
      name: 'Notion Acme HQ',
      credentialRef: null,
      credentialSource: 'oauth',
      keyId: result.keyId,
      sealed: result.sealed,
    };
    expect(await oauth.connectionSecret(c, request)).toBe('n-1');
    expect(calls).toHaveLength(1);
    await oauth.revokeOauth(c, request);
    expect(calls[1]).toMatchObject({
      url: 'https://api.notion.com/v1/oauth/revoke',
      body: { token: 'n-1' },
    });
    refuse = true;
    await expect(oauth.revokeOauth(c, request)).rejects.toThrow(
      'Notion no longer accepts this sign-in: reconnect it in Settings',
    );
  });

  it('is offered only with a client id and secret, and agents never get the secret', () => {
    for (const name of ['ASANA', 'NOTION']) vi.stubEnv(`${name}_OAUTH_CLIENT_ID`, '');
    expect(oauth.configuredOauth()).toEqual(['linear']);
    for (const name of ['LINEAR', 'ASANA', 'NOTION']) {
      vi.stubEnv(`${name}_OAUTH_CLIENT_SECRET`, 'client-sentinel');
      const env = config.providerEnvironment('claude');
      expect(env[`${name}_OAUTH_CLIENT_SECRET`]).toBeUndefined();
    }
    vi.stubEnv('LINEAR_OAUTH_CLIENT_SECRET', '');
    expect(oauth.configuredOauth()).toEqual([]);
    vi.stubEnv('LINEAR_OAUTH_CLIENT_SECRET', 'client-sentinel');
  });
});
