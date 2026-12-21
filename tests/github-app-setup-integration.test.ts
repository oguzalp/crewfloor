import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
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

describe.skipIf(!enabled)('Create GitHub App on PostgreSQL (#8c)', () => {
  let sql: any, server: Server, base: string;
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return {
      status: res.status,
      location: res.headers.get('location'),
      json: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null,
    };
  };
  const start = async () => {
    const res = await send('POST', '/github-app/setup', { name: 'my-crewfloor' });
    return new URL(res.json.action).searchParams.get('state')!;
  };
  const converts = () =>
    sql`SELECT id, payload FROM commands WHERE type='github-app.convert' ORDER BY created_at`;
  let sealed: string;
  const keyId = '0123456789abcdef';

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    const routes = await import('../apps/api/src/github-app-setup');
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    app.use('/api/v1', routes.githubAppCallbackRoutes, routes.githubAppSetupRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
    const raw = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({
      format: 'jwk',
    });
    const point = Buffer.concat([
      Buffer.from([4]),
      Buffer.from(raw.x!, 'base64url'),
      Buffer.from(raw.y!, 'base64url'),
    ]);
    sealed = await sealSecret('-----BEGIN RSA PRIVATE KEY-----', {
      keyId,
      publicKey: point.toString('base64'),
    });
  });
  beforeEach(async () => {
    await sql`DELETE FROM settings WHERE key='githubAppSetup'`;
    await sql`DELETE FROM commands WHERE type='github-app.convert'`;
  });
  afterAll(async () => {
    await sql`DELETE FROM connections WHERE kind='github_app'`;
    server?.close();
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('returns the manifest form and keeps the state out of the setup view', async () => {
    const res = await send('POST', '/github-app/setup', { name: 'my-crewfloor', org: 'acme' });
    expect(res.json.action).toMatch(
      /^https:\/\/github\.com\/organizations\/acme\/settings\/apps\/new\?state=[\w-]{32}$/,
    );
    expect(JSON.parse(res.json.manifest).redirect_url).toMatch(/\/api\/v1\/github-app\/callback$/);
    const view = (await send('GET', '/github-app/setup')).json;
    expect(view).toMatchObject({ status: 'started', name: 'my-crewfloor' });
    expect(view).not.toHaveProperty('state');
  });

  it('queues the code once for the right state; a wrong or reused state does nothing', async () => {
    const state = await start();
    const wrong = await send('GET', `/github-app/callback?code=c1&state=nope`);
    expect(wrong.location).toMatch(/\/settings\/connections\?githubApp=expired$/);
    expect(await converts()).toHaveLength(0);
    const ok = await send('GET', `/github-app/callback?code=c1&state=${state}`);
    expect(ok.status).toBe(303);
    expect(ok.location).toMatch(/githubApp=created$/);
    const again = await send('GET', `/github-app/callback?code=c2&state=${state}`);
    expect(again.location).toMatch(/githubApp=expired$/);
    const queued = await converts();
    expect(queued.map((c: any) => c.payload)).toEqual([{ code: 'c1' }]);
    expect((await send('GET', '/github-app/setup')).json.status).toBe('converting');
  });

  it('refuses a state older than an hour', async () => {
    const state = await start();
    await sql`UPDATE settings SET value = jsonb_set(value, '{at}', to_jsonb((now() - interval '61 minutes')::text))
      WHERE key='githubAppSetup'`;
    const res = await send('GET', `/github-app/callback?code=c1&state=${state}`);
    expect(res.location).toMatch(/githubApp=expired$/);
    expect(await converts()).toHaveLength(0);
  });

  it("creates a sealed GitHub App connection from the runner's answer", async () => {
    await send('GET', `/github-app/callback?code=c1&state=${await start()}`);
    const [command] = await converts();
    const other = await send('POST', `/runner/github-app/${crypto.randomUUID()}`, {
      error: 'x',
    });
    expect(other.json).toEqual({ ok: false });
    const res = await send('POST', `/runner/github-app/${command.id}`, {
      appId: '123',
      slug: 'my-crewfloor',
      htmlUrl: 'https://github.com/apps/my-crewfloor',
      sealed,
      keyId,
    });
    expect(res.json).toEqual({ ok: true });
    const view = (await send('GET', '/github-app/setup')).json;
    expect(view).toMatchObject({
      status: 'done',
      slug: 'my-crewfloor',
      installUrl: 'https://github.com/apps/my-crewfloor/installations/new',
    });
    const [c] = await sql`SELECT name, kind, app_id, credential_source, credential_ref, key_id
      FROM connections WHERE id=${view.connectionId}`;
    expect(c).toEqual({
      name: 'GitHub App my-crewfloor',
      kind: 'github_app',
      app_id: '123',
      credential_source: 'sealed',
      credential_ref: null,
      key_id: keyId,
    });
    // A late duplicate answer creates nothing more.
    const late = await send('POST', `/runner/github-app/${command.id}`, { error: 'x' });
    expect(late.json).toEqual({ ok: false });
  });

  it('shows the runner error, redacted, when conversion fails', async () => {
    await send('GET', `/github-app/callback?code=c1&state=${await start()}`);
    const [command] = await converts();
    await send('POST', `/runner/github-app/${command.id}`, {
      error: 'GitHub 404 converting the App: create the App again',
    });
    const view = (await send('GET', '/github-app/setup')).json;
    expect(view).toMatchObject({ status: 'failed', error: expect.stringMatching(/GitHub 404/) });
  });
});
