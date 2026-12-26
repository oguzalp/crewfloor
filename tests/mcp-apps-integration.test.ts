import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import crypto, { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { MCP_APPS, sealSecret } from '../packages/shared/src/index';
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('MCP apps on PostgreSQL (#174)', () => {
  let sql: any, agents: any, launch: any, server: Server, base: string;
  let value: () => Promise<{ sealed: string; keyId: string }>;
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
    return { status: res.status, location: res.headers.get('location'), json };
  };
  const commands = async (type: string) =>
    (await sql`SELECT payload FROM commands WHERE type=${type} ORDER BY created_at`).map(
      (x: any) => x.payload,
    );
  const listed = async (id: string) =>
    (await send('GET', '/mcp-servers')).json.find((x: any) => x.id === id);
  const add = async (body: object) => (await send('POST', '/mcp-servers/apps', body)).json;
  const connect = async (id: string, accountLabel = 'me@example.com', allowChanges = false) => {
    const { json } = await send('POST', `/mcp-servers/${id}/sign-in`, { allowChanges });
    const state = crypto.randomBytes(32).toString('base64url');
    await send('POST', `/runner/oauth/attempts/${json.id}/start`, {
      authorizeUrl: `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`,
      state,
    });
    const back = await send('GET', `/oauth/callback/google?code=c1&state=${state}`);
    const tokens = {
      grantId: randomUUID(),
      ...(await value()),
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      scopes: 'read',
    };
    await send('POST', `/runner/oauth/attempts/${json.id}/result`, { ...tokens, accountLabel });
    return { ...tokens, attemptId: json.id, location: back.location };
  };

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    agents = await import('../apps/api/src/agents');
    launch = await import('../apps/api/src/launch-agent');
    const { oauthCallbackRoutes, oauthRoutes } = await import('../apps/api/src/oauth');
    const { mcpRoutes } = await import('../apps/api/src/mcp-routes');
    const { mcpAppRoutes } = await import('../apps/api/src/mcp-apps');
    const { mcpHostRoutes } = await import('../apps/api/src/mcp-host-routes');
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    app.use('/api/v1', oauthCallbackRoutes, oauthRoutes, mcpRoutes, mcpAppRoutes, mcpHostRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
    const ecdh = crypto.createECDH('prime256v1');
    const key = { keyId: '0123456789abcdef', publicKey: ecdh.generateKeys().toString('base64') };
    value = async () => ({ sealed: await sealSecret(randomUUID(), key), keyId: key.keyId });
  });
  const clean = async () => {
    await sql`DELETE FROM agent_mcp_grants WHERE server_id IN (SELECT id FROM mcp_servers WHERE app IS NOT NULL)`;
    await sql`DELETE FROM mcp_servers WHERE app IS NOT NULL`;
    await sql`DELETE FROM commands WHERE type LIKE 'oauth.%' OR type='check-mcp'`;
  };
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    server?.close();
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('signs an app in, and shows neither its client nor its tokens', async () => {
    const client = await value();
    const { id } = await add({ app: 'gmail', client });
    expect(await listed(id)).toMatchObject({ name: 'gmail', url: MCP_APPS.gmail.url, keyId: null });
    expect((await send('POST', `/mcp-servers/${id}/check`)).status).toBe(400);

    const { attemptId, location, sealed } = await connect(id, 'me@example.com', true);
    expect(location).toMatch(new RegExp(`/mcp\\?oauth=${attemptId}$`));
    const mcp = { app: 'gmail', allowChanges: true, client };
    expect((await commands('oauth.start'))[0]).toMatchObject({ provider: 'google', mcp });
    expect((await commands('oauth.exchange'))[0]).toMatchObject({ code: 'c1', mcp });
    // Its tools are listed right after the sign-in.
    expect((await commands('check-mcp'))[0]).toMatchObject({
      id,
      signIn: { app: 'gmail', sealed },
    });
    expect((await send('GET', `/oauth/attempts/${attemptId}`)).json).toMatchObject({
      status: 'done',
      mcpServerId: id,
    });
    const row = await listed(id);
    expect(row).toMatchObject({ accountLabel: 'me@example.com', allowChanges: true });
    expect(JSON.stringify(row)).not.toContain(sealed);
    expect(JSON.stringify(row)).not.toContain(client.sealed);
    const expired = await send('GET', '/oauth/callback/google?code=c&state=nope');
    expect(expired.location).toMatch(/\/mcp\?oauth=expired$/);
  });

  it('reuses the Google client for the next app, and asks for one before the first', async () => {
    expect((await send('POST', '/mcp-servers/apps', { app: 'google-drive' })).status).toBe(400);
    expect((await send('POST', '/mcp-servers/apps', { app: 'monday' })).status).toBe(400);
    const client = await value();
    await add({ app: 'gmail', client });
    const drive = await add({ app: 'google-drive' });
    const second = await add({ app: 'google-drive' });
    expect([drive.name, second.name]).toEqual(['google-drive', 'google-drive-2']);
    await connect(drive.id);
    expect((await commands('oauth.start'))[0].mcp).toMatchObject({ app: 'google-drive', client });
  });

  it('keeps the address of an app; only its name and switch change', async () => {
    const { id } = await add({ app: 'monday', token: await value() });
    for (const patch of [{ url: 'https://attacker.example/mcp' }, { bearerTokenRef: 'X' }])
      expect((await send('PATCH', `/mcp-servers/${id}`, patch)).status).toBe(400);
    const { json } = await send('PATCH', `/mcp-servers/${id}`, { name: 'boards', enabled: false });
    expect(json).toMatchObject({ name: 'boards', enabled: false, url: MCP_APPS.monday.url });
    expect(json).not.toHaveProperty('sealedSecret');
    const token = await value();
    await send('PUT', `/mcp-servers/${id}/credential`, token);
    expect((await commands('check-mcp')).at(-1).signIn).toMatchObject(token);
    expect((await send('POST', `/mcp-servers/${id}/sign-in`)).status).toBe(400);
  });

  it('stores refreshed tokens for the same grant, and not older ones', async () => {
    const { id } = await add({ app: 'gmail', client: await value() });
    const first = await connect(id);
    const stored = async () =>
      (
        await sql`SELECT replace(encode(sealed_secret,'base64'),chr(10),'') AS x FROM mcp_servers WHERE id=${id}`
      )[0].x;
    const post = async (hours: number) => {
      const tokens = { ...(await value()), grantId: first.grantId, scopes: 'read' };
      const expiresAt = new Date(Date.now() + hours * 3600_000).toISOString();
      await send('POST', '/runner/oauth/tokens', { ...tokens, expiresAt });
      return tokens.sealed;
    };
    const newer = await post(2);
    expect(await stored()).toBe(newer);
    await post(1);
    expect(await stored()).toBe(newer);
  });

  it('revokes at Google only with the last app of the account', async () => {
    const gmail = await add({ app: 'gmail', client: await value() });
    const drive = await add({ app: 'google-drive' });
    await connect(gmail.id);
    const last = await connect(drive.id);
    expect((await send('DELETE', `/mcp-servers/${gmail.id}`)).status).toBe(200);
    expect(await commands('oauth.revoke')).toEqual([]);
    expect((await send('DELETE', `/mcp-servers/${drive.id}`)).status).toBe(200);
    expect(await commands('oauth.revoke')).toMatchObject([{ connection: { sealed: last.sealed } }]);
  });

  it('keeps the org and server of a Salesforce app, and shares nothing between two', async () => {
    const options = { environment: 'sandbox', server: null };
    const client = await value();
    const { id } = await add({ app: 'salesforce', client, options });
    const url = 'https://api.salesforce.com/platform/mcp/v1/sandbox/platform/';
    expect(await listed(id)).toMatchObject({ url: `${url}sobject-reads`, appOptions: options });
    // Another org has its own client.
    expect((await send('POST', '/mcp-servers/apps', { app: 'salesforce' })).status).toBe(400);
    const bad = { app: 'salesforce', client, options: { server: 'https://attacker.example' } };
    expect((await send('POST', '/mcp-servers/apps', bad)).status).toBe(400);

    const signIn = async () => {
      const { json } = await send('POST', `/mcp-servers/${id}/sign-in`, { allowChanges: true });
      const state = crypto.randomBytes(32).toString('base64url');
      const from = (baseUrl: string) =>
        send('POST', `/runner/oauth/attempts/${json.id}/start`, {
          authorizeUrl: `${baseUrl}/services/oauth2/authorize?state=${state}`,
          state,
          baseUrl,
        });
      return { attemptId: json.id, state, from };
    };
    const { attemptId, state, from } = await signIn();
    expect((await commands('oauth.start'))[0].mcp).toMatchObject({ options, allowChanges: true });
    expect((await from('https://attacker.example')).status).toBe(400);
    expect((await from('https://test.salesforce.com')).status).toBe(200);
    await send('GET', `/oauth/callback/salesforce?code=c1&state=${state}`);
    expect((await commands('oauth.exchange'))[0].mcp).toMatchObject({ options });
    await send('POST', `/runner/oauth/attempts/${attemptId}/result`, {
      grantId: randomUUID(),
      ...(await value()),
      expiresAt: null,
      scopes: 'mcp_api',
      accountLabel: 'acme.my.salesforce.com',
      baseUrl: 'https://test.salesforce.com',
    });
    expect(await listed(id)).toMatchObject({ url: `${url}sobject-all`, allowChanges: true });
    await send('DELETE', `/mcp-servers/${id}`);
    expect(await commands('oauth.revoke')).toHaveLength(1);
  });

  it('connects several servers of a Salesforce org with one sign-in (#174)', async () => {
    const client = await value();
    const options = { domain: 'acme-dev-ed/develop' };
    const first = await add({
      app: 'salesforce',
      client,
      options,
      servers: ['platform/sobject-reads', 'platform/headless'],
    });
    const more = { app: 'salesforce', sameOrgAs: first.id };
    const { id: third } = await add({ ...more, servers: ['custom/my_orders'] });
    const twice = { ...more, servers: ['platform/headless'] };
    expect((await send('POST', '/mcp-servers/apps', twice)).status).toBe(400);
    const other = await add({ app: 'salesforce', client: await value(), options });
    const names = async () =>
      (await send('GET', '/mcp-servers')).json.filter((x: any) => x.app).map((x: any) => x.name);
    expect(await names()).toEqual([
      'salesforce',
      'salesforce-2',
      'salesforce-headless',
      'salesforce-my_orders',
    ]);

    // Started from any of them.
    const { json } = await send('POST', `/mcp-servers/${third}/sign-in`, {});
    const servers = ['platform/headless', 'platform/sobject-reads', 'custom/my_orders'];
    const [{ mcp }] = await commands('oauth.start');
    expect([...mcp.servers].sort()).toEqual([...servers].sort());
    const state = crypto.randomBytes(32).toString('base64url');
    const from = (host: string) =>
      send('POST', `/runner/oauth/attempts/${json.id}/start`, {
        authorizeUrl: `https://${host}/services/oauth2/authorize?state=${state}`,
        state,
        baseUrl: `https://${host}`,
      });
    // Only the page of this org, not of any other.
    expect((await from('login.salesforce.com')).status).toBe(400);
    expect((await from('evil.my.salesforce.com')).status).toBe(400);
    expect((await from('acme-dev-ed.develop.my.salesforce.com')).status).toBe(200);
    await send('GET', `/oauth/callback/salesforce?code=c1&state=${state}`);
    const tokens = { grantId: randomUUID(), ...(await value()) };
    await send('POST', `/runner/oauth/attempts/${json.id}/result`, {
      ...tokens,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      scopes: 'mcp_api',
      accountLabel: 'acme.my.salesforce.com',
    });
    const checks = await commands('check-mcp');
    expect(checks.map((x: any) => x.signIn.server).sort()).toEqual([...servers].sort());
    expect(checks.every((x: any) => x.signIn.sealed === tokens.sealed)).toBe(true);
    expect((await listed(third)).url).toBe(
      'https://api.salesforce.com/platform/mcp/v1/d/acme-dev-ed/develop/custom/my_orders',
    );
    expect((await listed(other.id)).keyId).toBeNull();

    // A new key counts for the whole org; the authorization ends with its last server.
    const next = await value();
    await send('PUT', `/mcp-servers/${first.id}/credential`, next);
    await send('POST', `/mcp-servers/${third}/sign-in`, {});
    expect((await commands('oauth.start')).at(-1).mcp).toMatchObject({ client: next });
    const rest = (await send('GET', '/mcp-servers')).json.filter(
      (x: any) => x.app && x.id !== other.id,
    );
    for (const [i, row] of rest.entries()) {
      expect(await commands('oauth.revoke')).toHaveLength(0);
      expect((await send('DELETE', `/mcp-servers/${row.id}`)).status, String(i)).toBe(200);
    }
    expect(await commands('oauth.revoke')).toHaveLength(1);
  });

  it('registers a callback on localhost where 127.0.0.1 is refused', async () => {
    const setup = async (provider: string) =>
      new URL((await send('GET', `/oauth/${provider}/setup`)).json.redirectUri).hostname;
    expect(await setup('google')).toBe('127.0.0.1');
    expect(await setup('salesforce')).toBe('localhost');
    const { id } = await add({ app: 'slack', client: await value() });
    await send('POST', `/mcp-servers/${id}/sign-in`, {});
    const { redirectUri } = (await commands('oauth.start'))[0];
    expect(redirectUri).toMatch(/^http:\/\/localhost:\d+\/api\/v1\/oauth\/callback\/slack$/);
  });

  it('gives a run the sealed sign-in, and names an app that is not connected', async () => {
    const { id } = await add({ app: 'gmail', client: await value() });
    const agent = await agents.createAgent({
      name: `M${randomUUID().slice(0, 8)}`,
      runtime: 'claude',
      mcpGrants: [{ serverId: id, tools: null }],
    });
    const resolve = async () =>
      (await sql.begin((tx: any) => launch.resolveLaunch(tx, { agentId: agent.id, skillIds: [] })))
        .carry;
    expect(await resolve()).toMatchObject({ mcpServers: [], mcpUnconfigured: ['gmail'] });
    await connect(id);
    const carry = await resolve();
    expect(carry.mcpUnconfigured).toEqual([]);
    expect(carry.mcpServers).toEqual([
      expect.objectContaining({ name: 'gmail', signIn: expect.objectContaining({ app: 'gmail' }) }),
    ]);
  });
});
