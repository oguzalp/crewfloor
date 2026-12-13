import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { TaskSource } from '../packages/shared/src/index';
import { syncTaskSource } from '../apps/runner/src/task-sources';
import { deliveries, fixture, signedHeaders, TEST_SECRET } from './webhook-fixtures';
// Opt-in like the other integration tests: needs a dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
const LOCAL = '00000000-0000-0000-0000-000000000001';

describe.skipIf(!enabled)('Tracker webhooks on PostgreSQL (#68)', () => {
  let sql: any, api: any, box: any, hooks: any, config: any, server: Server, base: string;
  let previousRunner: any;
  const hook = async (sourceId: string, raw: string, headers: Record<string, string>) => {
    const res = await fetch(`${base}/hooks/${sourceId}`, { method: 'POST', headers, body: raw });
    return { status: res.status, headers: res.headers, text: await res.text() };
  };
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, text: await res.text() };
  };
  /** A source of `kind` with one known task and, unless `secret` is null, a sealed secret. */
  const newSource = async (kind: string, knownId: string, secret: string | null = TEST_SECRET) => {
    const [source] =
      await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${kind + ' ' + randomUUID()},${kind},'infinity') RETURNING id`;
    if (secret)
      await sql`UPDATE task_sources SET webhook_secret=${box.seal(secret, source.id)} WHERE id=${source.id}`;
    await sql`INSERT INTO tasks(source_id,external_id,title,external_url) VALUES(${source.id},${knownId},'Old title','https://t.test')`;
    return source.id as string;
  };
  const sourceRow = async (id: string) =>
    (
      await sql`SELECT next_sync_at,webhook_status,webhook_ok_at,webhook_last_at,webhook_secret,webhook_pending_token FROM task_sources WHERE id=${id}`
    )[0];
  const due = async (id: string) =>
    (await sql`SELECT next_sync_at <= now() AS due FROM task_sources WHERE id=${id}`)[0].due;
  /** The next tick's command for this source; the source is the only one due. */
  const tick = async (sourceId: string) => {
    await api.taskSourceTick();
    const [command] =
      await sql`SELECT id,payload FROM commands WHERE type='task-source-sync' AND status='pending' AND payload->>'sourceId'=${sourceId}`;
    if (command) await sql`UPDATE commands SET status='done' WHERE id=${command.id}`;
    return command?.payload;
  };

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    ({ config } = await import('../apps/api/src/config'));
    config.secretKey = randomBytes(32).toString('base64');
    box = await import('../apps/api/src/secret-box');
    api = await import('../apps/api/src/task-sources');
    hooks = await import('../apps/api/src/webhooks');
    [previousRunner] = await sql`SELECT value FROM settings WHERE key='runner'`;
    await sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ lastSeen: new Date(Date.now() + 3600000).toISOString() })})
      ON CONFLICT (key) DO UPDATE SET value=excluded.value`;
    await sql`UPDATE task_sources SET next_sync_at='infinity' WHERE kind<>'local'`;
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    // As in index.ts: the raw body is read before express.json could consume it.
    app.post(
      '/api/v1/hooks/:sourceId',
      express.raw({ type: '*/*', limit: '1mb' }),
      hooks.hookRoute,
    );
    app.use(express.json({ limit: '2mb' }));
    app.use('/api/v1', api.taskRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  afterAll(async () => {
    if (sql) {
      if (previousRunner)
        await sql`UPDATE settings SET value=${sql.json(previousRunner.value)} WHERE key='runner'`;
      else await sql`DELETE FROM settings WHERE key='runner'`;
      await sql`UPDATE task_sources SET next_sync_at='infinity' WHERE kind<>'local'`;
    }
    if (config) config.secretKey = '';
    server?.close();
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it.each(deliveries())(
    'accepts a signed $kind delivery and hints its known task to the next sync',
    async ({ kind, raw, id }) => {
      const sourceId = await newSource(kind, id);
      const res = await hook(sourceId, raw, signedHeaders(kind, raw));
      expect(res.status, res.text).toBe(200);
      const row = await sourceRow(sourceId);
      expect(row).toMatchObject({ webhook_status: 'ok' });
      expect(row.next_sync_at.getTime()).toBeLessThanOrEqual(Date.now());
      const command = await tick(sourceId);
      // Asana's fixture also names 1202, which is not a task of this source.
      expect(command.hinted).toEqual([id]);
      expect(await tick(sourceId)).toBeUndefined();
    },
  );

  it('refreshes a hinted task and its thread without waiting for the poll', async () => {
    const sourceId = await newSource('github', '42');
    const raw = fixture('github-issues');
    expect((await hook(sourceId, raw, signedHeaders('github', raw))).status).toBe(200);
    const command = await tick(sourceId);
    const issue = {
      externalId: '42',
      url: 'https://t.test/42',
      title: 'New title',
      description: '',
      status: 'review' as const,
    };
    const tracker: TaskSource = {
      list: async (cursor) => ({ tasks: [], cursor, done: true }),
      get: async () => null,
      getMany: async (ids) =>
        ids.includes('42') ? [{ task: issue, updatedAt: new Date().toISOString() }] : [],
      search: async () => ({ tasks: [], cursor: null, done: true }),
      updateStatus: async () => {},
      comment: async () => {},
      link: async () => {},
      updateFields: async () => {},
      listComments: async () => ({
        comments: [
          {
            id: 'c1',
            author: 'Ada',
            body: 'From the tracker',
            createdAt: '2026-12-09T10:00:00.000Z',
            updatedAt: '2026-12-09T10:00:00.000Z',
            origin: 'tracker',
          },
        ],
        truncated: false,
      }),
    };
    const ok = (path: string) => async (_id: string, body: unknown) => {
      const res = await send('POST', `/runner/task-sources/${sourceId}/${path}`, body);
      expect(res.status, res.text).toBe(200);
    };
    const fail = async (_id: string, error: string) => {
      throw new Error(error);
    };
    await syncTaskSource(command, ok('sync'), fail, ok('comments'), {
      github: () => tracker,
    });
    const [task] =
      await sql`SELECT id,title,status FROM tasks WHERE source_id=${sourceId} AND external_id='42'`;
    expect(task).toMatchObject({ title: 'New title', status: 'review' });
    const comments = await sql`SELECT body FROM task_comments WHERE task_id=${task.id}`;
    expect(comments.map((c: any) => c.body)).toEqual(['From the tracker']);
  });

  it('refuses a bad or missing signature, records it and logs no body or header value', async () => {
    const sourceId = await newSource('github', '42');
    const raw = fixture('github-issues');
    const forged = signedHeaders('github', raw, 'wrong-secret');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect((await hook(sourceId, raw, forged)).status).toBe(401);
      expect((await hook(sourceId, raw, { 'content-type': 'application/json' })).status).toBe(401);
      expect(warn.mock.calls).toEqual([
        [`hook ${sourceId} github bad_signature`],
        [`hook ${sourceId} github bad_signature`],
      ]);
      const logged = warn.mock.calls.flat().join('\n');
      for (const value of Object.values(forged)) expect(logged).not.toContain(value);
      expect(logged).not.toContain('Ignored');
    } finally {
      warn.mockRestore();
    }
    const row = await sourceRow(sourceId);
    expect(row.webhook_status).toBe('bad_signature');
    expect(row.webhook_ok_at).toBeNull();
    expect(await due(sourceId)).toBe(false);
    expect(await sql`SELECT 1 FROM task_source_deliveries WHERE source_id=${sourceId}`).toEqual([]);
  });

  it('refuses a stale Linear delivery, and any delivery without a secret or key', async () => {
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const linear = await newSource('linear', 'x');
      const old = fixture('linear-issue', { webhookTimestamp: Date.now() - 120_000 });
      expect((await hook(linear, old, signedHeaders('linear', old))).status).toBe(401);
      expect((await sourceRow(linear)).webhook_status).toBe('stale');

      const bare = await newSource('jira', 'x', null);
      const raw = fixture('jira-issue-updated');
      expect((await hook(bare, raw, signedHeaders('jira', raw))).status).toBe(401);
      expect((await sourceRow(bare)).webhook_status).toBe('no_secret');

      const sealed = await newSource('jira', 'x');
      const key = config.secretKey;
      config.secretKey = '';
      try {
        expect((await hook(sealed, raw, signedHeaders('jira', raw))).status).toBe(401);
      } finally {
        config.secretKey = key;
      }
      expect((await sourceRow(sealed)).webhook_status).toBe('no_secret');
    } finally {
      quiet.mockRestore();
    }
  });

  it('answers 404 for an unknown, local or malformed source id', async () => {
    const raw = fixture('github-issues');
    for (const id of [randomUUID(), LOCAL, 'not-a-uuid'])
      expect((await hook(id, raw, signedHeaders('github', raw))).status).toBe(404);
  });

  it('takes a repeated delivery once: no new row, no new due time, no second hint', async () => {
    const sourceId = await newSource('github', '42');
    const raw = fixture('github-issues');
    const headers = signedHeaders('github', raw);
    expect((await hook(sourceId, raw, headers)).status).toBe(200);
    expect((await tick(sourceId)).hinted).toEqual(['42']);
    await sql`UPDATE task_sources SET next_sync_at='infinity', sync_started_at=NULL WHERE id=${sourceId}`;
    expect((await hook(sourceId, raw, headers)).status).toBe(200);
    expect(await due(sourceId)).toBe(false);
    expect(
      await sql`SELECT delivery_id FROM task_source_deliveries WHERE source_id=${sourceId}`,
    ).toHaveLength(1);
    await sql`UPDATE task_sources SET next_sync_at=now() WHERE id=${sourceId}`;
    expect((await tick(sourceId)).hinted).toEqual([]);
  });

  it('echoes the Asana handshake storing nothing, and keeps a Notion token pending', async () => {
    const asana = await newSource('asana', 'x', null);
    const echoed = await hook(asana, '', { 'x-hook-secret': 'asana-handshake-secret' });
    expect(echoed.status).toBe(200);
    expect(echoed.headers.get('x-hook-secret')).toBe('asana-handshake-secret');
    expect(await sourceRow(asana)).toMatchObject({
      webhook_secret: null,
      webhook_status: null,
      webhook_pending_token: null,
    });

    const notion = await newSource('notion', 'x', null);
    const token = JSON.stringify({ verification_token: 'secret_notion_token_1' });
    const json = { 'content-type': 'application/json' };
    expect((await hook(notion, token, json)).status).toBe(200);
    const row = await sourceRow(notion);
    expect(row.webhook_secret).toBeNull();
    expect(row.webhook_pending_token.toString('utf8')).not.toContain('secret_notion_token_1');
    const listed = JSON.parse((await send('GET', '/task-sources')).text);
    expect(listed.find((x: any) => x.id === notion).webhookPendingToken).toBe(
      'secret_notion_token_1',
    );
    // The pending token is not the secret: a delivery signed with it is refused.
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const raw = fixture('notion-page');
    const res = await hook(notion, raw, signedHeaders('notion', raw, 'secret_notion_token_1'));
    quiet.mockRestore();
    expect(res.status).toBe(401);
  });

  it('seals a secret set through PATCH, never returns it, and refuses it without a key', async () => {
    const [connection] =
      await sql`INSERT INTO connections(name,kind,credential_ref) VALUES(${'GH ' + randomUUID()},'github_token','GITHUB_TOKEN') RETURNING id`;
    const [source] =
      await sql`INSERT INTO task_sources(name,kind,connection_id,config,next_sync_at) VALUES(${'gh ' + randomUUID()},'github',${connection.id},${sql.json({ owner: 'acme', repo: 'app', labels: ['agent'] })},'infinity') RETURNING id`;
    const secret = 'my-webhook-secret-123';
    config.hosted = true;
    try {
      const set = await send('PATCH', `/task-sources/${source.id}`, { webhookSecret: secret });
      expect(set.status, set.text).toBe(200);
      expect(set.text).not.toContain(secret);
      const body = JSON.parse(set.text);
      expect(body.webhookSecretSetAt).not.toBeNull();
      expect(body.webhookUrl).toBe(`${config.origin}/api/v1/hooks/${source.id}`);
      expect((await send('GET', '/task-sources')).text).not.toContain(secret);
    } finally {
      config.hosted = false;
    }
    const row = await sourceRow(source.id);
    expect(row.webhook_secret.toString('utf8')).not.toContain(secret);
    const raw = fixture('github-issues');
    expect((await hook(source.id, raw, signedHeaders('github', raw, secret))).status).toBe(200);
    // Local mode: no URL a tracker could reach.
    const local = JSON.parse((await send('GET', '/task-sources')).text);
    expect(local.find((x: any) => x.id === source.id).webhookUrl).toBeNull();

    const key = config.secretKey;
    config.secretKey = '';
    try {
      const refused = await send('PATCH', `/task-sources/${source.id}`, {
        webhookSecret: 'another-one',
      });
      expect(refused.status).toBe(409);
      expect(refused.text).toContain('CREWFLOOR_SECRET_KEY');
    } finally {
      config.secretKey = key;
    }
    const cleared = await send('PATCH', `/task-sources/${source.id}`, { webhookSecret: null });
    expect(JSON.parse(cleared.text).webhookSecretSetAt).toBeNull();
    expect((await sourceRow(source.id)).webhook_secret).toBeNull();
    expect(
      (await send('PATCH', `/task-sources/${source.id}`, { webhookSecret: 'short' })).status,
    ).toBe(400);
  });

  it('polls every 30 min at most while deliveries arrive, and on the interval otherwise', async () => {
    const finish = async (okAt: string | null) => {
      const sourceId = await newSource('github', '42');
      await sql`UPDATE task_sources SET webhook_ok_at=${okAt}, sync_interval_minutes=5 WHERE id=${sourceId}`;
      await api.applySyncResult(sourceId, { tasks: [], cursor: null, done: true });
      return ((await sourceRow(sourceId)).next_sync_at.getTime() - Date.now()) / 60_000;
    };
    expect(await finish(new Date().toISOString())).toBeGreaterThan(29);
    expect(await finish(new Date(Date.now() - 25 * 3600_000).toISOString())).toBeLessThan(6);
    expect(await finish(null)).toBeLessThan(6);
  });

  it('deletes deliveries older than 7 days', async () => {
    const sourceId = await newSource('github', '42');
    await sql`INSERT INTO task_source_deliveries(workspace_id,source_id,delivery_id,received_at)
      SELECT (SELECT id FROM workspaces ORDER BY created_at LIMIT 1), ${sourceId}, d, at
      FROM (VALUES ('old', now() - interval '8 days'), ('new', now())) AS x(d, at)`;
    await hooks.pruneDeliveries();
    const left =
      await sql`SELECT delivery_id FROM task_source_deliveries WHERE source_id=${sourceId}`;
    expect(left.map((x: any) => x.delivery_id)).toEqual(['new']);
  });
});
