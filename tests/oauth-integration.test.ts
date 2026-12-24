import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import crypto, { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { sealSecret } from '../packages/shared/src/sealed';
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('OAuth connections on PostgreSQL (#9)', () => {
  let sql: any, server: Server, base: string;
  let seal: (text: string) => Promise<string>;
  const keyId = '0123456789abcdef';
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
  const commands = (type: string) =>
    sql`SELECT id, payload FROM commands WHERE type=${type} ORDER BY created_at`;
  const attempt = async (id: string) => (await send('GET', `/oauth/attempts/${id}`)).json;
  /** A sign-in up to the point where the browser is at the provider. */
  const waiting = async (connectionId?: string) => {
    const { json } = await send('POST', '/oauth/linear/start', { connectionId });
    const state = crypto.randomBytes(32).toString('base64url');
    await send('POST', `/runner/oauth/attempts/${json.id}/start`, {
      authorizeUrl: `https://linear.app/oauth/authorize?state=${state}`,
      state,
    });
    return { id: json.id as string, state };
  };
  const inAnHour = (hours: number) => new Date(Date.now() + hours * 3600_000).toISOString();
  const connect = async (connectionId?: string) => {
    const { id, state } = await waiting(connectionId);
    await send('GET', `/oauth/callback/linear?code=c&state=${state}`);
    const tokens = {
      grantId: randomUUID(),
      sealed: await seal('first'),
      keyId,
      expiresAt: inAnHour(1),
      scopes: 'read write',
    };
    await send('POST', `/runner/oauth/attempts/${id}/result`, { ...tokens, accountLabel: 'Acme' });
    return { ...tokens, attemptId: id, connectionId: (await attempt(id)).connectionId as string };
  };
  const row = async (id: string) =>
    (
      await sql`SELECT name, kind, credential_source, account_label, oauth_grant,
        replace(encode(sealed_secret,'base64'), chr(10), '') AS sealed FROM connections WHERE id=${id}`
    )[0];

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    const { oauthCallbackRoutes, oauthRoutes } = await import('../apps/api/src/oauth');
    const { agentRoutes } = await import('../apps/api/src/agent-routes');
    const { connectionTestRoutes } = await import('../apps/api/src/connection-test');
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    const [runner] = await sql`SELECT id FROM runners WHERE is_default`;
    app.use((req: any, _res: unknown, next: () => void) => {
      req.runner = { id: runner.id, isDefault: true };
      next();
    });
    app.use('/api/v1', oauthCallbackRoutes, oauthRoutes, agentRoutes, connectionTestRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
    const raw = crypto
      .generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
      .publicKey.export({ format: 'jwk' });
    const point = [
      Buffer.from([4]),
      Buffer.from(raw.x!, 'base64url'),
      Buffer.from(raw.y!, 'base64url'),
    ];
    seal = (text) =>
      sealSecret(text, { keyId, publicKey: Buffer.concat(point).toString('base64') });
  });
  const clean = async () => {
    await sql`DELETE FROM connections WHERE credential_source='oauth'`;
    await sql`DELETE FROM oauth_attempts`;
    await sql`DELETE FROM commands WHERE type LIKE 'oauth.%' OR type='connection.test'`;
  };
  beforeEach(clean);
  afterAll(async () => {
    await clean();
    server?.close();
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('names the callback address a sign-in will send, before any app is set up', async () => {
    const { json } = await send('GET', '/oauth/linear/setup');
    await waiting();
    const [start] = await commands('oauth.start');
    expect(json).toEqual({ redirectUri: start.payload.redirectUri });
    expect((await send('GET', '/oauth/unknown/setup')).status).toBe(400);
  });

  it('makes a connection from one sign-in, and the state works once', async () => {
    const { id, state } = await waiting();
    expect((await commands('oauth.start'))[0].payload).toEqual({
      attemptId: id,
      provider: 'linear',
      redirectUri: expect.stringMatching(/\/api\/v1\/oauth\/callback\/linear$/),
    });
    expect(await attempt(id)).toMatchObject({ status: 'waiting' });
    const wrong = await send('GET', '/oauth/callback/linear?code=c1&state=nope');
    expect(wrong.location).toMatch(/oauth=expired$/);
    const ok = await send('GET', `/oauth/callback/linear?code=c1&state=${state}`);
    expect(ok.location).toMatch(new RegExp(`/settings/connections\\?oauth=${id}$`));
    const again = await send('GET', `/oauth/callback/linear?code=c2&state=${state}`);
    expect(again.location).toMatch(/oauth=expired$/);
    const exchanges = await commands('oauth.exchange');
    expect(exchanges.map((c: any) => c.payload.code)).toEqual(['c1']);
    const sealed = await seal('tokens');
    const result = {
      grantId: randomUUID(),
      sealed,
      keyId,
      expiresAt: inAnHour(1),
      scopes: 'read write',
      accountLabel: 'Acme',
    };
    await send('POST', `/runner/oauth/attempts/${id}/result`, result);
    await send('POST', `/runner/oauth/attempts/${id}/result`, result);
    const { status, connectionId } = await attempt(id);
    expect(status).toBe('done');
    expect(await row(connectionId)).toEqual({
      name: 'Linear Acme',
      kind: 'linear_key',
      credential_source: 'oauth',
      account_label: 'Acme',
      oauth_grant: result.grantId,
      sealed,
    });
    const listed = (await send('GET', '/connections')).json.find((c: any) => c.id === connectionId);
    expect(listed).not.toHaveProperty('sealedSecret');
  });

  it('refuses an old state, a foreign authorize URL and a denied sign-in', async () => {
    const old = await waiting();
    await sql`UPDATE oauth_attempts SET created_at=now() - interval '16 minutes' WHERE id=${old.id}`;
    const late = await send('GET', `/oauth/callback/linear?code=c&state=${old.state}`);
    expect(late.location).toMatch(/oauth=expired$/);
    const { json } = await send('POST', '/oauth/linear/start', {});
    const foreign = await send('POST', `/runner/oauth/attempts/${json.id}/start`, {
      authorizeUrl: 'https://linear.app.evil.example/oauth/authorize?x=1',
      state: 'a'.repeat(43),
    });
    expect(foreign.status).toBeGreaterThanOrEqual(400);
    expect(await attempt(json.id)).toMatchObject({ status: 'starting', authorizeUrl: null });
    const denied = await waiting();
    await send('GET', `/oauth/callback/linear?error=access_denied&state=${denied.state}`);
    expect(await attempt(denied.id)).toMatchObject({
      status: 'failed',
      error: 'Linear access was not granted',
    });
    expect(await commands('oauth.exchange')).toHaveLength(0);
  });

  it('stores refreshed tokens only for the same grant and only newer ones', async () => {
    const c = await connect();
    const post = async (over: object) => {
      const { grantId, scopes } = c;
      await send('POST', '/runner/oauth/tokens', { grantId, scopes, keyId, ...over });
      return (await row(c.connectionId)).sealed;
    };
    const second = await seal('second');
    expect(await post({ sealed: second, expiresAt: inAnHour(2) })).toBe(second);
    const other = await seal('other');
    expect(await post({ sealed: other, expiresAt: inAnHour(1.5) })).toBe(second);
    expect(await post({ sealed: other, expiresAt: inAnHour(9), grantId: randomUUID() })).toBe(
      second,
    );
    // Reconnecting keeps the connection and ends the old grant's say.
    const again = await connect(c.connectionId);
    expect(again.connectionId).toBe(c.connectionId);
    expect(await post({ sealed: other, expiresAt: inAnHour(9) })).toBe(again.sealed);
  });

  it('keeps a test result when the test refreshed the tokens', async () => {
    const c = await connect();
    await send('POST', `/connections/${c.connectionId}/test`);
    const [command] = await commands('connection.test');
    expect(command.payload).toMatchObject({ credentialSource: 'oauth', kind: 'linear_key' });
    await send('POST', '/runner/oauth/tokens', {
      grantId: c.grantId,
      sealed: await seal('second'),
      keyId,
      expiresAt: inAnHour(2),
      scopes: '',
    });
    await send('POST', `/runner/connections/${c.connectionId}/test`, {
      commandId: command.id,
      accountLabel: 'Crewfloor app',
      error: null,
    });
    expect((await row(c.connectionId)).account_label).toBe('Crewfloor app');
  });

  it('#77: takes a GitLab sign-in only on the named https server and stores that address', async () => {
    const { json } = await send('POST', '/oauth/gitlab/start', {});
    const state = crypto.randomBytes(32).toString('base64url');
    const start = (authorizeUrl: string, baseUrl: string | null) =>
      send('POST', `/runner/oauth/attempts/${json.id}/start`, { authorizeUrl, state, baseUrl });
    const page = `https://git.acme.io/oauth/authorize?state=${state}`;
    expect((await start(page, null)).status).toBe(400);
    expect((await start(page, 'https://gitlab.com')).status).toBe(400);
    expect((await start(page.replace('https', 'http'), 'http://git.acme.io')).status).toBe(400);
    expect((await start(page, 'https://git.acme.io')).status).toBe(200);
    await send('GET', `/oauth/callback/gitlab?code=c&state=${state}`);
    await send('POST', `/runner/oauth/attempts/${json.id}/result`, {
      grantId: randomUUID(),
      sealed: await seal('tokens'),
      keyId,
      expiresAt: inAnHour(2),
      scopes: 'api write_repository',
      accountLabel: '@crew',
      baseUrl: 'https://git.acme.io',
    });
    const { connectionId } = await attempt(json.id);
    const [c] = await sql`SELECT name, kind, base_url FROM connections WHERE id=${connectionId}`;
    expect(c).toEqual({
      name: 'GitLab @crew',
      kind: 'gitlab_token',
      base_url: 'https://git.acme.io',
    });
  });

  it('can be renamed but not edited, and removing it queues the revoke', async () => {
    const c = await connect();
    const path = `/connections/${c.connectionId}`;
    expect((await send('PATCH', path, { name: 'Our Linear' })).json.name).toBe('Our Linear');
    const edit = await send('PATCH', path, { name: 'x', credentialSource: 'env' });
    expect(edit.status).toBe(400);
    expect((await row(c.connectionId)).account_label).toBe('Acme');
    expect((await send('DELETE', path)).status).toBe(200);
    expect((await commands('oauth.revoke')).map((x: any) => x.payload.connection)).toEqual([
      {
        name: 'Our Linear',
        credentialRef: null,
        sealed: c.sealed,
        keyId,
        credentialSource: 'oauth',
      },
    ]);
  });
});
