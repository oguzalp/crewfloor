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

describe.skipIf(!enabled)('Tracker queries on PostgreSQL (#221)', () => {
  let sql: any, server: Server, base: string, connectionId: string, timeout: { ms: number };
  const send = async (path: string, body: unknown) => {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };
  const heartbeat = (lastSeen: string) =>
    sql`INSERT INTO settings(key, value) VALUES ('runner', ${sql.json({ lastSeen })})
      ON CONFLICT (key) DO UPDATE SET value=excluded.value`;
  const commands = () =>
    sql`SELECT id, payload FROM commands WHERE type='tracker.discover' AND status='pending'
      AND payload->'connection'->>'name' LIKE 'Query %'`;
  const taken = async () => {
    for (;;) {
      const [command] = await commands();
      if (command) return command;
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const discover = () =>
    send('/task-sources/discover', { kind: 'github', what: 'repos', connectionId });

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    const { agentRoutes } = await import('../apps/api/src/agent-routes');
    const routes = await import('../apps/api/src/tracker-queries');
    timeout = routes.queryTimeout;
    // express is a dependency of apps/api only.
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    app.use('/api/v1', agentRoutes, routes.trackerQueryRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
    connectionId = (
      await send('/connections', {
        name: 'Query ' + randomUUID(),
        kind: 'github_token',
        credentialRef: 'CREWFLOOR_TEST_GITHUB',
      })
    ).json.id;
  });
  afterAll(async () => {
    server?.close();
    await sql`DELETE FROM commands WHERE type='tracker.discover'`;
    await sql`DELETE FROM connections WHERE id=${connectionId}`;
    await sql`DELETE FROM settings WHERE key='runner'`;
  });

  it('hands the runner reply to the waiting request', async () => {
    await heartbeat(new Date().toISOString());
    const reply = discover();
    const command = await taken();
    expect(command.payload.query).toEqual({ op: 'discover', kind: 'github', what: 'repos' });
    await send(`/runner/tracker-queries/${command.id}`, { items: [{ id: 'o/r', name: 'o/r' }] });
    expect(await reply).toEqual({
      status: 200,
      json: { items: [{ id: 'o/r', name: 'o/r' }], truncated: false },
    });
    await sql`UPDATE commands SET status='accepted' WHERE id=${command.id}`;
  });

  it('answers 503 at once when the runner is offline, queuing nothing', async () => {
    await heartbeat('2026-01-01T00:00:00Z');
    expect((await discover()).status).toBe(503);
    expect(await commands()).toHaveLength(0);
  });

  it('answers 504 after the wait and removes the command nobody took', async () => {
    await heartbeat(new Date().toISOString());
    timeout.ms = 100;
    expect((await discover()).status).toBe(504);
    expect(await commands()).toHaveLength(0);
    timeout.ms = 15_000;
  });

  it('searches a saved source through the runner', async () => {
    await heartbeat(new Date().toISOString());
    const [source] = await sql`INSERT INTO task_sources(name,kind,connection_id,config,next_sync_at)
      VALUES(${'Search ' + randomUUID()},'github',${connectionId},${sql.json({ owner: 'o', repo: 'r' })},'infinity')
      RETURNING id`;
    try {
      const reply = send(`/task-sources/${source.id}/search`, { query: 'bug' });
      const command = await taken();
      expect(command.payload.query).toMatchObject({ op: 'search', query: 'bug', cursor: null });
      await send(`/runner/tracker-queries/${command.id}`, { tasks: [], cursor: '2' });
      expect((await reply).json).toEqual({ tasks: [], cursor: '2', truncated: false });
      await sql`UPDATE commands SET status='accepted' WHERE id=${command.id}`;
      expect((await send(`/task-sources/${randomUUID()}/search`, {})).status).toBe(404);
    } finally {
      await sql`DELETE FROM task_sources WHERE id=${source.id}`;
    }
  });

  it('imports a pasted link once, into the source that holds it', async () => {
    await heartbeat(new Date().toISOString());
    const [source] = await sql`INSERT INTO task_sources(name,kind,connection_id,config,next_sync_at)
      VALUES(${'Link ' + randomUUID()},'github',${connectionId},${sql.json({ owner: 'o', repo: 'link' })},'infinity')
      RETURNING id, name`;
    const link = 'https://github.com/o/link/issues/7';
    const task = { externalId: '7', url: link, title: 'Seven', status: 'new' };
    const paste = async (tasks: unknown[]) => {
      const reply = send('/task-imports', { link });
      const command = await taken();
      expect(command.payload.query).toMatchObject({ op: 'lookup', ref: '7' });
      await send(`/runner/tracker-queries/${command.id}`, { tasks });
      await sql`UPDATE commands SET status='accepted' WHERE id=${command.id}`;
      return reply;
    };
    try {
      expect((await paste([])).status).toBe(404);
      const first = await paste([task]);
      expect(first).toEqual({
        status: 202,
        json: {
          sourceId: source.id,
          sourceName: source.name,
          externalId: '7',
          title: 'Seven',
          added: 1,
        },
      });
      expect((await paste([task])).json.added).toBe(0);
      expect(
        await sql`SELECT external_id FROM task_source_items WHERE source_id=${source.id}`,
      ).toHaveLength(1);
      expect((await send('/task-imports', { link: 'nonsense' })).status).toBe(400);
      await heartbeat('2026-01-01T00:00:00Z');
      expect((await send('/task-imports', { link })).status).toBe(503);
    } finally {
      await sql`DELETE FROM task_sources WHERE id=${source.id}`;
    }
  });
});
