import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
// Opt-in like the other integration tests: needs a dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Model catalogs on PostgreSQL (#103)', () => {
  let sql: any, server: Server, base: string;
  // The runner heartbeat is shared state: later files expect it as they left it.
  let heartbeat: unknown[] = [];
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: await res.json() };
  };
  const connection = async (kind = 'openrouter_key') =>
    (
      await send('POST', '/connections', {
        name: 'Models ' + randomUUID(),
        kind,
        credentialRef: kind === 'anthropic_key' ? 'ANTHROPIC_API_KEY' : 'OPENROUTER_API_KEY',
      })
    ).json;
  const pending = (key: string) =>
    sql`SELECT id, payload FROM commands WHERE type='models.list' AND status='pending'
      AND payload->>'key'=${key}`;
  const online = (lastSeen = new Date().toISOString()) =>
    sql`INSERT INTO settings (key, value) VALUES ('runner', ${sql.json({ lastSeen })})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  const model = (id: string) => ({
    id,
    name: null,
    contextLength: null,
    inputPrice: null,
    outputPrice: null,
    isDefault: false,
  });

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    const { agentRoutes } = await import('../apps/api/src/agent-routes');
    const { modelCatalogRoutes } = await import('../apps/api/src/model-catalog');
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    const [runner] = await sql`SELECT id FROM runners WHERE is_default`;
    app.use((req: any, _res: unknown, next: () => void) => {
      req.runner = { id: runner.id, isDefault: true };
      next();
    });
    app.use('/api/v1', agentRoutes, modelCatalogRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
    heartbeat = await sql`SELECT value FROM settings WHERE key='runner'`;
    await online();
  });
  afterAll(async () => {
    server?.close();
    if (heartbeat.length)
      await sql`UPDATE settings SET value=${sql.json((heartbeat[0] as any).value)} WHERE key='runner'`;
    else await sql`DELETE FROM settings WHERE key='runner'`;
    await sql`DELETE FROM commands WHERE type='models.list'`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('serves the built-in list and queues one load, with the reference and never a value', async () => {
    const c = await connection();
    const first = await send('GET', `/model-catalog?runtime=openrouter&connectionId=${c.id}`);
    await send('GET', `/model-catalog?runtime=openrouter&connectionId=${c.id}`);
    expect(first.json).toMatchObject({ source: 'builtin', refreshable: true, refreshing: true });
    expect(first.json.models.map((m: any) => m.id)).toEqual(['openrouter/auto']);
    const commands = await pending(`openrouter:${c.id}`);
    expect(commands).toHaveLength(1);
    expect(commands[0].payload).toMatchObject({
      source: 'openrouter',
      connection: { kind: 'openrouter_key', credentialRef: 'OPENROUTER_API_KEY' },
    });
  });

  it('stores the list, keeps it over a failed refresh, and drops it on edit', async () => {
    const c = await connection();
    const key = `openrouter:${c.id}`;
    await send('POST', '/model-catalog/refresh', { runtime: 'openrouter', connectionId: c.id });
    const [first] = await pending(key);
    await sql`UPDATE commands SET status='accepted' WHERE id=${first.id}`;
    const ok = await send('POST', '/runner/model-catalog', {
      commandId: first.id,
      models: [model('a/one'), model('b/two')],
      error: null,
    });
    expect(ok.json.applied).toBe(true);
    const live = (await send('GET', `/model-catalog?runtime=openrouter&connectionId=${c.id}`)).json;
    expect(live).toMatchObject({ source: 'live', refreshing: false, lastError: null });
    expect(live.models.map((m: any) => m.id)).toEqual(['openrouter/auto', 'a/one', 'b/two']);
    // Fresh and good: an open queues nothing.
    expect(await pending(key)).toHaveLength(0);

    await send('POST', '/model-catalog/refresh', { runtime: 'openrouter', connectionId: c.id });
    const [second] = await pending(key);
    await send('POST', '/runner/model-catalog', {
      commandId: second.id,
      models: [],
      error: 'OpenRouter answered HTTP 500\nsk-ant-api03-abcdefghijklmnopqrstuvwxyz',
    });
    const kept = (await send('GET', `/model-catalog?runtime=openrouter&connectionId=${c.id}`)).json;
    expect(kept.source).toBe('live');
    expect(kept.models).toHaveLength(3);
    expect(kept.lastError).toContain('OpenRouter answered HTTP 500');
    expect(kept.lastError).not.toContain('abcdefghijklmnop');

    await send('PATCH', `/connections/${c.id}`, { credentialRef: 'OPENROUTER_OTHER_KEY' });
    expect((await sql`SELECT 1 FROM model_catalogs WHERE key=${key}`).length).toBe(0);
    // A late answer for the old key is dropped.
    await sql`UPDATE commands SET status='pending' WHERE id=${first.id}`;
    const late = await send('POST', '/runner/model-catalog', {
      commandId: first.id,
      models: [model('stale/model')],
      error: null,
    });
    expect(late.json.applied).toBe(false);
  });

  it('loads the Claude Code sign-in list from the CLI itself, with no connection', async () => {
    await sql`DELETE FROM model_catalogs WHERE key='claude:local'`;
    const first = (await send('GET', '/model-catalog?runtime=claude')).json;
    expect(first).toMatchObject({ source: 'builtin', refreshable: true });
    expect(first.models.map((m: any) => m.id)).toContain('opus');
    const [command] = await pending('claude:local');
    expect(command.payload).toMatchObject({ source: 'claude_local', connection: null });
    const ok = await send('POST', '/runner/model-catalog', {
      commandId: command.id,
      models: [model('claude-next-9')],
      error: null,
    });
    expect(ok.json.applied).toBe(true);
    const live = (await send('GET', '/model-catalog?runtime=claude')).json;
    expect(live.source).toBe('live');
    expect(live.models.map((m: any) => m.id)).toContain('claude-next-9');
    await sql`DELETE FROM model_catalogs WHERE key='claude:local'`;
  });

  it('loads the public OpenRouter list without a connection', async () => {
    await sql`DELETE FROM model_catalogs WHERE key='openrouter:local'`;
    const view = (await send('GET', '/model-catalog?runtime=openrouter')).json;
    expect(view).toMatchObject({ source: 'builtin', refreshable: true });
    const [command] = await pending('openrouter:local');
    expect(command.payload).toMatchObject({ source: 'openrouter', connection: null });
  });

  it('refuses a connection of another runtime, and a refresh while the runner is offline', async () => {
    const c = await connection('anthropic_key');
    expect(
      (await send('GET', `/model-catalog?runtime=openrouter&connectionId=${c.id}`)).status,
    ).toBe(400);
    await online(new Date(Date.now() - 60_000).toISOString());
    const offline = await send('POST', '/model-catalog/refresh', {
      runtime: 'claude',
      connectionId: c.id,
    });
    expect(offline.status).toBe(503);
    await online();
  });
});
