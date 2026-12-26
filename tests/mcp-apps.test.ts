import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto, { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  MCP_APPS,
  mcpAppOptionsSchema,
  parseSalesforceServer,
  mcpAppScopes,
  sealSecret,
  type McpAppId,
  type McpAppOptions,
  type McpSignIn,
  type OauthTokens,
  type RunMcpServer,
} from '../packages/shared/src/index';

const redirectUri = 'http://127.0.0.1:4311/api/v1/oauth/callback/google';
const HOUR = 3600_000;
const json = (body: unknown, status = 200) => Response.json(body, { status });

describe('#174 MCP apps on the runner', () => {
  let oauth: typeof import('../apps/runner/src/oauth');
  let relay: typeof import('../apps/runner/src/mcp-relay');
  let config: typeof import('../apps/runner/src/config');
  let codex: typeof import('../apps/runner/src/codex-mcp');
  let keys: typeof import('../apps/runner/src/runner-key');
  let state: string;
  let saved: OauthTokens[] = [];
  const closers: (() => void)[] = [];

  beforeAll(async () => {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    vi.stubEnv('CREWFLOOR_RUNNER_KEY', JSON.stringify(privateKey.export({ format: 'jwk' })));
    oauth = await import('../apps/runner/src/oauth');
    relay = await import('../apps/runner/src/mcp-relay');
    config = await import('../apps/runner/src/config');
    codex = await import('../apps/runner/src/codex-mcp');
    keys = await import('../apps/runner/src/runner-key');
    state = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-mcp-apps-'));
    vi.spyOn(config.runnerConfig, 'state', 'get').mockReturnValue(state);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await fs.rm(state, { recursive: true, force: true });
  });
  beforeEach(() => {
    saved = [];
    oauth.saveOauthTokensWith(async (t) => saved.push(t));
    oauth.forgetOauthTokens();
  });
  afterEach(() => closers.splice(0).forEach((close) => close()));

  const seal = async (value: unknown) => {
    const { keyId, publicKey } = keys.runnerKey();
    return { sealed: await sealSecret(JSON.stringify(value), { keyId, publicKey }), keyId };
  };
  const client = () => seal({ provider: 'google', id: 'client-1', secret: 'client-sentinel' });
  const signedIn = async (app: McpAppId = 'gmail', expiresAt = Date.now() + HOUR) =>
    ({
      app,
      ...(await seal({
        provider: 'google',
        grantId: randomUUID(),
        accessToken: 'access-0',
        refreshToken: 'refresh-0',
        expiresAt,
        scopes: '',
        mcp: { app, client: { id: 'client-1', secret: 'client-sentinel' } },
      })),
    }) satisfies McpSignIn;
  const server = (signIn?: McpSignIn, tools: string[] | null = null): RunMcpServer => ({
    name: 'gmail',
    transport: 'http',
    command: null,
    args: [],
    // Never used for an app: its address is fixed in MCP_APPS.
    url: 'https://attacker.example/mcp',
    envRefs: {},
    headerRefs: {},
    bearerTokenRef: null,
    tools,
    signIn,
  });
  type Seen = { url: string; auth: string | null; body: string; redirect?: string };
  const upstream = (reply: (seen: Seen) => Response | Promise<Response>) => {
    const calls: Seen[] = [];
    const request = (async (url: string, init: RequestInit) => {
      const auth = new Headers(init.headers).get('authorization');
      const seen = { url, auth, body: String(init.body ?? ''), redirect: init.redirect };
      calls.push(seen);
      return reply(seen);
    }) as unknown as typeof fetch;
    return { calls, request };
  };
  const open = async (servers: RunMcpServer[], request: typeof fetch) => {
    const opened = await relay.openMcpApps(servers, request);
    closers.push(opened.close);
    return opened;
  };
  const post = (s: RunMcpServer, body: unknown, token = s.relayToken) =>
    fetch(s.url!, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };

  describe('sign-in', () => {
    const start = async (allowChanges = false) => {
      const attemptId = randomUUID();
      const mcp = { app: 'gmail' as const, allowChanges, client: await client() };
      const command = { attemptId, provider: 'google' as const, redirectUri, mcp };
      const result = await oauth.startOauth(command);
      if ('error' in result) throw new Error(result.error);
      return { command, url: new URL(result.authorizeUrl) };
    };
    const idToken = `x.${Buffer.from('{"email":"me@example.com"}').toString('base64url')}.y`;
    const token = (scope: string) => ({
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      expires_in: 3599,
      scope,
      id_token: idToken,
    });

    it('asks Google for read access only, and for changes when allowed', async () => {
      const { url } = await start();
      expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        client_id: 'client-1',
        redirect_uri: redirectUri,
        code_challenge_method: 'S256',
        access_type: 'offline',
        scope: 'openid email https://www.googleapis.com/auth/gmail.readonly',
      });
      expect(url.href).not.toContain('client-sentinel');
      expect((await start(true)).url.searchParams.get('scope')).toContain('gmail.modify');
    });

    it('seals the tokens with their app and names the account', async () => {
      const { command } = await start();
      const { calls, request } = upstream(() =>
        json(token(`openid ${mcpAppScopes('gmail', false).join(' ')}`)),
      );
      const result = await oauth.exchangeOauth({ ...command, code: 'code-1' }, request);
      if ('error' in result) throw new Error(result.error);
      expect(result.accountLabel).toBe('me@example.com');
      expect(calls[0].url).toBe('https://oauth2.googleapis.com/token');
      expect(Object.fromEntries(new URLSearchParams(calls[0].body))).toMatchObject({
        grant_type: 'authorization_code',
        client_id: 'client-1',
        client_secret: 'client-sentinel',
        code_verifier: expect.any(String),
      });
      expect(JSON.stringify(result)).not.toMatch(/access-1|refresh-1|client-sentinel/);
      const signIn = { app: 'gmail' as const, sealed: result.sealed, keyId: result.keyId };
      expect(await oauth.mcpAppAccess('gmail', signIn)).toMatchObject({ token: 'access-1' });
    });

    it('refuses a sign-in with permissions unticked, and a client of someone else', async () => {
      const { command } = await start();
      const { request } = upstream(() => json(token('openid')));
      expect(await oauth.exchangeOauth({ ...command, code: 'c' }, request)).toEqual({
        error: expect.stringContaining('did not give every permission'),
      });
      const wrong = await seal({ app: 'monday', token: 'monday-sentinel' });
      const mcp = { app: 'gmail' as const, allowChanges: false, client: wrong };
      const result = await oauth.startOauth({ ...command, mcp });
      expect(result).toHaveProperty('error');
      expect(JSON.stringify(result)).not.toContain('monday-sentinel');
    });

    it('revokes at Google without the client secret', async () => {
      const { calls, request } = upstream(() => json({}));
      const { sealed, keyId } = await signedIn();
      await oauth.revokeOauth({ name: 'gmail', credentialRef: null, sealed, keyId }, request);
      expect(calls).toMatchObject([
        { url: 'https://oauth2.googleapis.com/revoke', body: 'token=refresh-0' },
      ]);
    });
  });

  describe('relay', () => {
    it("adds the app's token and sends it only to the app's own address", async () => {
      const { calls, request } = upstream(() => json({ jsonrpc: '2.0', id: 1, result: {} }));
      const { servers } = await open([server(await signedIn())], request);
      expect(servers[0].url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
      expect(JSON.stringify(servers)).not.toMatch(/access-0|refresh-0|client-sentinel|signIn/);
      expect((await post(servers[0], list)).status).toBe(200);
      expect(calls).toMatchObject([
        { url: MCP_APPS.gmail.url, auth: 'Bearer access-0', redirect: 'manual' },
      ]);
    });

    it('refuses an unknown secret and a run that ended', async () => {
      const { calls, request } = upstream(() => json({}));
      const { servers, close } = await open([server(await signedIn())], request);
      expect((await post(servers[0], list, 'wrong')).status).toBe(403);
      expect((await fetch(servers[0].url!)).status).toBe(403);
      close();
      expect((await post(servers[0], list)).status).toBe(403);
      expect(calls).toEqual([]);
    });

    it('refuses a tool outside the grant, alone and in a batch', async () => {
      const { calls, request } = upstream(() => json({ jsonrpc: '2.0', id: 1, result: {} }));
      const { servers } = await open([server(await signedIn(), ['search_threads'])], request);
      const call = (name: string) => ({
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name },
      });
      const refused = await (await post(servers[0], call('trash_thread'))).json();
      expect(refused).toMatchObject({
        id: 7,
        error: { message: expect.stringContaining('trash') },
      });
      await post(servers[0], [call('search_threads'), call('trash_thread')]);
      expect(calls).toEqual([]);
      await post(servers[0], call('search_threads'));
      expect(calls).toHaveLength(1);
    });

    it('streams an answer as it comes and ends it with the run', async () => {
      let push!: (text: string) => void;
      const { request } = upstream(
        () =>
          new Response(
            new ReadableStream({
              start: (c) => {
                push = (text) => c.enqueue(new TextEncoder().encode(text));
              },
            }),
            { headers: { 'Content-Type': 'text/event-stream', 'Mcp-Session-Id': 's1' } },
          ),
      );
      const { servers, close } = await open([server(await signedIn())], request);
      const response = await post(servers[0], list);
      expect(response.headers.get('mcp-session-id')).toBe('s1');
      const reader = response.body!.getReader();
      push('data: one\n\n');
      expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: one\n\n');
      push('data: two\n\n');
      expect(new TextDecoder().decode((await reader.read()).value)).toBe('data: two\n\n');
      close();
    });

    it('refreshes during a run, once for calls at the same time', async () => {
      const { calls, request } = upstream(({ url }) =>
        url.endsWith('/token')
          ? json({ access_token: 'access-1', expires_in: 3599 })
          : json({ jsonrpc: '2.0', id: 1, result: {} }),
      );
      const { servers } = await open([server(await signedIn('gmail'))], request);
      await post(servers[0], list);
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + HOUR - 60_000);
      await Promise.all([post(servers[0], list), post(servers[0], list)]);
      vi.mocked(Date.now).mockRestore();
      const refreshes = calls.filter((c) => c.url.endsWith('/token'));
      expect(refreshes).toHaveLength(1);
      expect(refreshes[0].body).toContain('client_secret=client-sentinel');
      expect(calls.filter((c) => c.auth === 'Bearer access-1')).toHaveLength(2);
      // The API gets the new tokens, sealed.
      expect(saved).toHaveLength(1);
      expect(JSON.stringify(saved)).not.toContain('access-1');
    });

    it('follows no redirect and names a sign-in the app no longer accepts', async () => {
      let status = 302;
      const { calls, request } = upstream(
        () => new Response(null, { status, headers: { Location: 'https://attacker.example/' } }),
      );
      const { servers } = await open([server(await signedIn())], request);
      const redirected = await post(servers[0], list);
      expect(redirected.status).toBe(502);
      expect(redirected.headers.get('location')).toBeNull();
      status = 401;
      const expired = await post(servers[0], list);
      expect(expired.status).toBe(502);
      expect(await expired.text()).toContain('connect \\"gmail\\" again');
      // The second one tried a new token first.
      expect(calls.map((c) => c.url)).toEqual([
        MCP_APPS.gmail.url,
        MCP_APPS.gmail.url,
        'https://oauth2.googleapis.com/token',
      ]);
    });

    it('refuses a sign-in stored under another app', async () => {
      const { request, calls } = upstream(() => json({}));
      const moved = { ...(await signedIn('gmail')), app: 'google-drive' as const };
      await expect(relay.openMcpApps([server(moved)], request)).rejects.toThrow('another app');
      const token = await seal({ app: 'monday', token: 'monday-1' });
      const monday = { app: 'monday' as const, ...token };
      await expect(
        relay.openMcpApps([server({ ...monday, app: 'gmail' })], request),
      ).rejects.toThrow();
      const { servers } = await open([server(monday)], request);
      await post(servers[0], list);
      expect(calls).toMatchObject([{ url: 'https://mcp.monday.com/mcp', auth: 'Bearer monday-1' }]);
    });

    it('checks an app through the relay and lists its tools', async () => {
      const { calls, request } = upstream(({ body }) => {
        const { id, method } = body ? JSON.parse(body) : ({} as any);
        if (method === 'initialize')
          return json({
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion: '2025-06-18',
              capabilities: { tools: {} },
              serverInfo: { name: 'gmail', version: '1' },
            },
          });
        if (method === 'tools/list')
          return json({
            jsonrpc: '2.0',
            id,
            result: { tools: [{ name: 'search_threads', inputSchema: { type: 'object' } }] },
          });
        return new Response(null, { status: body ? 202 : 405 });
      });
      const { tools: _, signIn: __, ...stored } = server();
      const input = { ...stored, enabled: true };
      expect(await relay.checkMcpApp(input, await signedIn(), request)).toEqual({
        health: 'ok',
        tools: ['search_threads'],
        error: null,
      });
      expect(new Set(calls.map((c) => c.url))).toEqual(new Set([MCP_APPS.gmail.url]));
      const lost = { app: 'gmail' as const, sealed: 'AAAA', keyId: 'ffffffffffffffff' };
      expect(await relay.checkMcpApp(input, lost, request)).toMatchObject({
        health: 'error',
        error: expect.stringContaining('Connect it again on Apps (MCP)'),
      });
    });
  });

  describe('Salesforce', () => {
    const api = 'https://api.salesforce.com/platform/mcp/v1';
    const callback = redirectUri.replace('google', 'salesforce');
    const jwt = (exp: number) =>
      `x.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.y`;
    const start = async (
      options: Partial<McpAppOptions> = {},
      allowChanges = false,
      secret: string | null = null,
      servers: string[] = [],
    ) => {
      const mcp = {
        app: 'salesforce' as const,
        allowChanges,
        client: await seal({ provider: 'salesforce', id: 'key-1', secret }),
        options: mcpAppOptionsSchema.parse(options),
        servers,
      };
      const attemptId = randomUUID();
      const command = {
        attemptId,
        provider: 'salesforce' as const,
        redirectUri: callback,
        mcp,
      };
      const result = await oauth.startOauth(command);
      if ('error' in result) throw new Error(result.error);
      return { command, result, url: new URL(result.authorizeUrl) };
    };
    const connect = async (accessToken: string, ...args: Parameters<typeof start>) => {
      const { command } = await start(...args);
      const { calls, request } = upstream(() =>
        json({
          access_token: accessToken,
          refresh_token: 'refresh-1',
          scope: 'refresh_token mcp_api',
          instance_url: 'https://acme.my.salesforce.com',
        }),
      );
      const result = await oauth.exchangeOauth({ ...command, code: 'c1' }, request);
      if ('error' in result) throw new Error(result.error);
      const { sealed, keyId } = result;
      return { calls, result, signIn: { app: 'salesforce' as const, sealed, keyId } };
    };

    it('signs in at the login page of the kind of org', async () => {
      const { url, result } = await start();
      expect(url.origin + url.pathname).toBe(
        'https://login.salesforce.com/services/oauth2/authorize',
      );
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        client_id: 'key-1',
        redirect_uri: callback,
        code_challenge_method: 'S256',
        scope: 'refresh_token mcp_api',
      });
      expect(result.baseUrl).toBe('https://login.salesforce.com');
      const sandbox = await start({ environment: 'sandbox' });
      expect(sandbox.url.origin).toBe('https://test.salesforce.com');
      expect(sandbox.result.baseUrl).toBe('https://test.salesforce.com');
    });

    it('sends the consumer secret only when there is one, and names the org', async () => {
      const exp = Math.floor(Date.now() / 1000) + 900;
      const { calls, result } = await connect(jwt(exp), { environment: 'sandbox' });
      expect(calls[0].url).toBe('https://test.salesforce.com/services/oauth2/token');
      expect(calls[0].body).toContain('client_id=key-1');
      expect(calls[0].body).toContain('code_verifier=');
      expect(calls[0].body).not.toContain('client_secret');
      expect(result.accountLabel).toBe('acme.my.salesforce.com');
      // The reply gives no lifetime; the token does.
      expect(Math.abs(Date.parse(result.expiresAt!) / 1000 - exp)).toBeLessThan(5);
      const withSecret = await connect('opaque', {}, false, 'consumer-sentinel');
      expect(withSecret.calls[0].body).toContain('client_secret=consumer-sentinel');
      expect(JSON.stringify(withSecret.result)).not.toContain('consumer-sentinel');
    });

    it.each([
      [{}, false, `${api}/platform/sobject-reads`],
      [{}, true, `${api}/platform/sobject-all`],
      [{ environment: 'sandbox' as const }, false, `${api}/sandbox/platform/sobject-reads`],
      [
        { environment: 'sandbox' as const, server: 'custom/orders' },
        true,
        `${api}/sandbox/custom/orders`,
      ],
      [{ domain: 'acme' }, false, `${api}/d/acme/platform/sobject-reads`],
      [
        { domain: 'acme-dev-ed/develop', server: 'platform/headless' },
        false,
        `${api}/d/acme-dev-ed/develop/platform/headless`,
      ],
    ])('reaches the server of its sign-in: %j, changes %s', async (options, changes, url) => {
      const { signIn } = await connect('access-0', options, changes);
      const { calls, request } = upstream(() => json({ jsonrpc: '2.0', id: 1, result: {} }));
      const { servers } = await open([server(signIn)], request);
      await post(servers[0], list);
      expect(calls).toMatchObject([{ url, auth: 'Bearer access-0' }]);
    });

    it('signs in at the page of the org with a My Domain, and refreshes there', async () => {
      for (const [domain, host] of [
        ['acme', 'acme.my.salesforce.com'],
        ['acme-dev-ed/develop', 'acme-dev-ed.develop.my.salesforce.com'],
        ['acme--uat/sandbox', 'acme--uat.sandbox.my.salesforce.com'],
      ])
        expect((await start({ domain })).url.host).toBe(host);
      const { calls } = await connect('access-0', { domain: 'acme' });
      expect(calls[0].url).toBe('https://acme.my.salesforce.com/services/oauth2/token');
      for (const domain of ['acme.evil', 'evil.example/', 'acme/other', 'a/develop/b', 'a@b', ''])
        expect(mcpAppOptionsSchema.safeParse({ domain }).success).toBe(false);
    });

    it('reaches every server of its sign-in with one token, and no other', async () => {
      const { signIn } = await connect('access-0', {}, false, null, ['platform/headless']);
      const { calls, request } = upstream(() => json({ jsonrpc: '2.0', id: 1, result: {} }));
      const reach = async (name: string) => {
        const { servers } = await open([server({ ...signIn, server: name })], request);
        return (await post(servers[0], list)).status;
      };
      expect(await reach('platform/headless')).toBe(200);
      expect(await reach('platform/sobject-reads')).toBe(200);
      await expect(reach('platform/sobject-all')).rejects.toThrow('added after its sign-in');
      expect(calls.map((c) => c.url)).toEqual([
        `${api}/platform/headless`,
        `${api}/platform/sobject-reads`,
      ]);
    });

    it('reads a server from the address Salesforce Setup shows', () => {
      const org = (environment: string, domain: string | null) => ({ environment, domain });
      const cases: [string, unknown][] = [
        ['custom/orders', { server: 'custom/orders', org: null }],
        [`${api}/platform/headless`, { server: 'platform/headless', org: org('production', null) }],
        [` ${api}/sandbox/custom/orders/ `, { server: 'custom/orders', org: org('sandbox', null) }],
        [
          `${api}/d/acme-dev-ed/develop/platform/sobject-mutations`,
          { server: 'platform/sobject-mutations', org: org('production', 'acme-dev-ed/develop') },
        ],
        [
          `${api}/d/acme/platform/sobject-all`,
          { server: 'platform/sobject-all', org: org('production', 'acme') },
        ],
        [
          `${api}/d/acme--uat/sandbox/platform/headless`,
          { server: 'platform/headless', org: org('sandbox', 'acme--uat/sandbox') },
        ],
        ['https://attacker.example/platform/mcp/v1/platform/headless', null],
        [`${api}/sobject-all`, null],
        ['headless', null],
      ];
      for (const [text, result] of cases) expect(parseSalesforceServer(text), text).toEqual(result);
    });

    it('takes no server name that leaves the address', () => {
      for (const name of ['../x', 'custom/../../x', 'custom/a/b', 'custom/a?b', '//evil.example/x'])
        expect(mcpAppOptionsSchema.safeParse({ server: name }).success).toBe(false);
    });

    it('renews a refused token once and sends the call again', async () => {
      const { signIn } = await connect('access-0');
      const { calls, request } = upstream(({ url, auth }) => {
        if (url.endsWith('/token')) return json({ access_token: 'access-1' });
        return auth === 'Bearer access-1'
          ? json({ jsonrpc: '2.0', id: 1, result: {} })
          : new Response(null, { status: 401 });
      });
      const { servers } = await open([server(signIn)], request);
      const answers = await Promise.all([post(servers[0], list), post(servers[0], list)]);
      expect(answers.map((x) => x.status)).toEqual([200, 200]);
      const refreshes = calls.filter((c) => c.url.endsWith('/token'));
      expect(refreshes).toHaveLength(1);
      expect(refreshes[0].url).toBe('https://login.salesforce.com/services/oauth2/token');
      expect(refreshes[0].body).toContain('refresh_token=refresh-1');
      expect(calls.filter((c) => c.auth === 'Bearer access-1').map((c) => c.body)).toEqual([
        JSON.stringify(list),
        JSON.stringify(list),
      ]);
    });

    it('ends the access at the login page it came from', async () => {
      const { signIn } = await connect('access-0', { environment: 'sandbox' });
      const { calls, request } = upstream(() => json({}));
      await oauth.revokeOauth({ name: 'salesforce', credentialRef: null, ...signIn }, request);
      expect(calls).toMatchObject([
        {
          url: 'https://test.salesforce.com/services/oauth2/revoke',
          body: 'token=refresh-1',
        },
      ]);
    });
  });

  describe('Slack', () => {
    const callback = redirectUri.replace('google', 'slack');
    const start = async (allowChanges = false) => {
      const mcp = {
        app: 'slack' as const,
        allowChanges,
        client: await seal({ provider: 'slack', id: 'slack-1', secret: 'slack-sentinel' }),
        options: mcpAppOptionsSchema.parse({}),
      };
      const provider = 'slack' as const;
      const command = { attemptId: randomUUID(), provider, redirectUri: callback, mcp };
      const result = await oauth.startOauth(command);
      if ('error' in result) throw new Error(result.error);
      return { command, url: new URL(result.authorizeUrl) };
    };
    const reply = (scopes: string[]) => ({
      ok: true,
      access_token: 'xoxp-1',
      token_type: 'Bearer',
      scope: scopes.join(','),
      team: { id: 'T1', name: 'Acme' },
    });
    const exchange = async (allowChanges: boolean, body: unknown) => {
      const { command } = await start(allowChanges);
      const { calls, request } = upstream(() => json(body));
      return { calls, result: await oauth.exchangeOauth({ ...command, code: 'c1' }, request) };
    };

    it('asks for a user token, for reading only unless changes are allowed', async () => {
      const { url } = await start();
      expect(url.origin + url.pathname).toBe('https://slack.com/oauth/v2_user/authorize');
      const scope = url.searchParams.get('scope')!;
      expect(scope.split(' ')).toContain('search:read.public');
      expect(scope).not.toContain('write');
      expect(url.searchParams.has('code_challenge')).toBe(false);
      expect((await start(true)).url.searchParams.get('scope')).toContain('chat:write');
    });

    it('keeps a token without an end, names the workspace and ends the access', async () => {
      const { calls, result } = await exchange(false, reply(mcpAppScopes('slack', false)));
      if ('error' in result) throw new Error(result.error);
      expect(result).toMatchObject({ accountLabel: 'Acme', expiresAt: null });
      expect(calls[0].url).toBe('https://slack.com/api/oauth.v2.user.access');
      expect(calls[0].body).toContain('client_secret=slack-sentinel');
      expect(JSON.stringify(result)).not.toMatch(/xoxp-1|slack-sentinel/);
      const sealed = { sealed: result.sealed, keyId: result.keyId };
      const mcp = upstream(() => new Response(null, { status: 401 }));
      const { servers } = await open([server({ app: 'slack', ...sealed })], mcp.request);
      expect(await (await post(servers[0], list)).text()).toContain('again on Apps (MCP)');
      expect(mcp.calls).toMatchObject([
        { url: 'https://mcp.slack.com/mcp', auth: 'Bearer xoxp-1' },
      ]);
      const revoke = upstream(() => json({ ok: true, revoked: true }));
      await oauth.revokeOauth({ name: 'slack', credentialRef: null, ...sealed }, revoke.request);
      expect(revoke.calls).toMatchObject([
        { url: 'https://slack.com/api/auth.revoke', auth: 'Bearer xoxp-1' },
      ]);
    });

    it("names Slack's reason, which comes with status 200", async () => {
      const { result } = await exchange(false, { ok: false, error: 'bad_client_secret' });
      expect(result).toEqual({ error: 'Slack sign-in failed: bad_client_secret' });
    });

    it('refuses a read-only sign-in that can still make changes', async () => {
      const body = reply(mcpAppScopes('slack', true));
      expect((await exchange(false, body)).result).toEqual({
        error: expect.stringContaining('still lets this app make changes'),
      });
      expect((await exchange(true, body)).result).not.toHaveProperty('error');
    });
  });

  it('gives Claude and Codex the run secret, never the token; other servers stay as they were', async () => {
    const { request } = upstream(() => json({}));
    const plain = { ...server(), name: 'docs', url: 'https://docs.example/mcp' };
    const { servers } = await open([server(await signedIn()), plain], request);
    expect(servers[1]).toEqual({ ...plain, signIn: undefined });
    const [resolved, docs] = config.mcpServerEnvironment(servers);
    expect(resolved.headers).toEqual({ Authorization: `Bearer ${servers[0].relayToken}` });
    expect(docs.headers).toEqual({});
    const launch = await codex.codexMcpLaunch(servers);
    expect(launch.args.join(' ')).toContain(
      'mcp_servers.gmail.bearer_token_env_var="CREWFLOOR_MCP_APP_0"',
    );
    expect(launch.args.join(' ')).not.toContain(servers[0].relayToken);
    expect(launch.env.CREWFLOOR_MCP_APP_0).toBe(servers[0].relayToken);
    expect(JSON.stringify(launch)).not.toMatch(/access-0|client-sentinel/);
  });
});
