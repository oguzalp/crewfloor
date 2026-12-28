import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { CommentList, ExternalTask, TaskSource } from '../packages/shared/src/index';
import { asanaTaskSource } from '../apps/runner/src/asana';
import { notionTaskSource } from '../apps/runner/src/notion';
import { jiraTaskSource } from '../apps/runner/src/jira';
import { syncTaskSource } from '../apps/runner/src/task-sources';
// Opt-in like the other integration tests: needs a dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
const REF = 'CREWFLOOR_FAKE_TRACKER_KEY';
const LOCAL = '00000000-0000-0000-0000-000000000001';

/** In-memory tracker: a change counter is the cursor, two tasks per page. */
function fakeTracker() {
  let clock = 0;
  const items = new Map<string, { task: ExternalTask; seq: number }>();
  const calls: string[] = [];
  const comments = new Set<string>();
  // Each issue's thread as the tracker would list it; an Error makes the read fail.
  const threads = new Map<string, CommentList | Error>();
  let refuseStatus = false;
  const put = (task: ExternalTask) => items.set(task.externalId, { task, seq: ++clock });
  const source: TaskSource = {
    list: async (cursor) => {
      const after = Number(cursor ?? 0);
      const changed = [...items.values()]
        .filter((x) => x.seq > after)
        .sort((a, b) => a.seq - b.seq);
      const page = changed.slice(0, 2);
      return {
        tasks: page.map((x) => x.task),
        cursor: String(page.at(-1)?.seq ?? after),
        done: changed.length <= 2,
      };
    },
    get: async (id) => items.get(id)?.task ?? null,
    getMany: async (ids) => {
      calls.push(`getMany:${ids.join(',')}`);
      return ids.flatMap((id) => {
        const item = items.get(id);
        return item ? [{ task: item.task, updatedAt: new Date().toISOString() }] : [];
      });
    },
    search: async () => ({ tasks: [], cursor: null, done: true }),
    updateStatus: async (id, status) => {
      calls.push(`status:${id}:${status}`);
      if (refuseStatus) throw new Error('tracker said no');
      put({ ...items.get(id)!.task, status });
    },
    comment: async (id, _body, key) => {
      calls.push(`comment:${id}`);
      comments.add(key);
    },
    link: async (id) => {
      calls.push(`link:${id}`);
    },
    updateFields: async (id, fields) => {
      calls.push(`fields:${id}`);
      const current = items.get(id)!.task;
      const drop = new Set(fields.removeLabels);
      const labels = (current.labels ?? []).filter((l) => !drop.has(l));
      for (const l of fields.addLabels) if (!labels.includes(l)) labels.push(l);
      put({
        ...current,
        ...(fields.title !== undefined && { title: fields.title }),
        ...(fields.description !== undefined && { description: fields.description }),
        labels,
      });
    },
    listComments: async (id) => {
      const thread = threads.get(id);
      if (thread instanceof Error) throw thread;
      return thread ?? { comments: [], truncated: false };
    },
  };
  const task = (n: number, extra: Partial<ExternalTask> = {}) =>
    put({
      externalId: `ISSUE-${n}`,
      url: `https://tracker.test/${n}`,
      title: `Issue ${n}`,
      description: `Body ${n}`,
      status: 'new',
      ...extra,
    });
  return {
    source,
    calls,
    comments,
    threads,
    put,
    task,
    items,
    refuse: (v: boolean) => (refuseStatus = v),
  };
}

describe.skipIf(!enabled)('Task sources on PostgreSQL', () => {
  let steps: any;
  let sql: any, db: any, api: any, service: any, migrations: any, server: Server, base: string;
  let previousRunner: any;
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: await res.json() };
  };
  const post = async (id: string, body: unknown) => {
    const { status, json } = await send('POST', `/runner/task-sources/${id}/sync`, body);
    expect(status, JSON.stringify(json)).toBe(200);
  };
  const postComments = async (id: string, body: unknown) => {
    const { status, json } = await send('POST', `/runner/task-sources/${id}/comments`, body);
    expect(status, JSON.stringify(json)).toBe(200);
  };
  const failed = async (id: string, error: string) => {
    const { status, json } = await send('POST', `/runner/task-sources/${id}/failure`, { error });
    expect(status, JSON.stringify(json)).toBe(200);
  };
  const newSource = async (credentialRef = REF) => {
    const [connection] =
      await sql`INSERT INTO connections(name,kind,credential_ref) VALUES(${'Tracker ' + randomUUID()},'anthropic_key',${credentialRef}) RETURNING id`;
    const [source] =
      await sql`INSERT INTO task_sources(name,kind,connection_id) VALUES(${'Fake ' + randomUUID()},'fake',${connection.id}) RETURNING id`;
    return source.id as string;
  };
  /** One worker tick and one runner execution of the resulting command. */
  const sync = async (sourceId: string, tracker: ReturnType<typeof fakeTracker>) => {
    await sql`UPDATE task_sources SET next_sync_at=now(), sync_started_at=NULL WHERE id=${sourceId}`;
    await api.taskSourceTick();
    const [command] =
      await sql`SELECT id,payload FROM commands WHERE type='task-source-sync' AND status='pending' AND payload->>'sourceId'=${sourceId}`;
    await sql`UPDATE commands SET status='done' WHERE id=${command.id}`;
    await syncTaskSource(command.payload, post, failed, postComments, {
      fake: () => tracker.source,
    });
    return command.payload;
  };
  const tasksOf = (sourceId: string) =>
    sql`SELECT external_id,title,description,status,external_url FROM tasks WHERE source_id=${sourceId} ORDER BY external_id`;
  const taskId = async (sourceId: string, externalId: string) =>
    (await sql`SELECT id FROM tasks WHERE source_id=${sourceId} AND external_id=${externalId}`)[0]
      .id as string;
  const pendingOutbox = (id: string) =>
    sql`SELECT op,payload,attempts,last_error FROM task_outbox WHERE task_id=${id} AND done_at IS NULL`;
  const schemaSnapshot = async () => [
    ...(await sql`SELECT table_name,column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position`),
    ...(await sql`SELECT conrelid::regclass::text tbl,conname,pg_get_constraintdef(oid) def FROM pg_constraint WHERE connamespace='public'::regnamespace ORDER BY 1,2`),
    ...(await sql`SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY 1`),
  ];

  beforeAll(async () => {
    process.env[REF] = 'fake-tracker-secret';
    ({ sql, db } = await import('../apps/api/src/db'));
    migrations = await import('../apps/api/src/migrate');
    await migrations.migrate();
    api = await import('../apps/api/src/task-sources');
    service = await import('../apps/api/src/service');
    steps = await import('../apps/api/src/workflow-steps');
    [previousRunner] = await sql`SELECT value FROM settings WHERE key='runner'`;
    await sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ lastSeen: new Date(Date.now() + 3600000).toISOString() })})
      ON CONFLICT (key) DO UPDATE SET value=excluded.value`;
    // Sources left by earlier runs must not lease commands during this one.
    await sql`UPDATE task_sources SET next_sync_at='infinity' WHERE kind<>'local'`;
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json({ limit: '2mb' }));
    app.use('/api/v1', api.taskRoutes);
    app.use('/api/v1', (await import('../apps/api/src/agent-routes')).agentRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  afterAll(async () => {
    delete process.env[REF];
    if (sql) {
      if (previousRunner)
        await sql`UPDATE settings SET value=${sql.json(previousRunner.value)} WHERE key='runner'`;
      else await sql`DELETE FROM settings WHERE key='runner'`;
      await sql`UPDATE task_sources SET next_sync_at='infinity' WHERE kind<>'local'`;
    }
    server?.close();
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('keeps local tasks local and writes no outbox rows for them', async () => {
    const created =
      await sql`INSERT INTO tasks(title) VALUES('Local fixture') RETURNING id,source_id`;
    expect(created[0].source_id).toBe(LOCAL);
    const patched = await send('PATCH', `/tasks/${created[0].id}`, {
      title: 'Renamed',
      status: 'in_progress',
    });
    expect(patched.status).toBe(200);
    expect(patched.json).toMatchObject({ title: 'Renamed', status: 'in_progress' });
    expect(await pendingOutbox(created[0].id)).toHaveLength(0);
    expect((await send('PATCH', `/tasks/${randomUUID()}`, { status: 'done' })).status).toBe(404);
    expect(
      (
        await send('POST', `/runner/task-sources/${LOCAL}/sync`, {
          tasks: [],
          cursor: null,
          done: true,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await send('POST', `/runner/task-sources/${randomUUID()}/sync`, {
          tasks: [],
          cursor: null,
          done: true,
        })
      ).status,
    ).toBe(404);
  });

  it('imports once and follows the tracker without duplicates', async () => {
    const sourceId = await newSource();
    const tracker = fakeTracker();
    for (const n of [1, 2, 3]) tracker.task(n);
    await sync(sourceId, tracker);
    const first = await tasksOf(sourceId);
    expect(first.map((x: any) => x.external_id)).toEqual(['ISSUE-1', 'ISSUE-2', 'ISSUE-3']);
    const [source] =
      await sql`SELECT cursor,synced_at,next_sync_at FROM task_sources WHERE id=${sourceId}`;
    expect(source.cursor).toBe('3');
    expect(source.synced_at).not.toBeNull();
    expect(source.next_sync_at.getTime()).toBeGreaterThan(Date.now());

    await sync(sourceId, tracker);
    // The same page applied twice changes nothing either.
    const page = { tasks: [...tracker.items.values()].map((x) => x.task), cursor: '3', done: true };
    await post(sourceId, page);
    await post(sourceId, page);
    expect(await tasksOf(sourceId)).toEqual(first);

    tracker.task(2, { title: 'Renamed upstream', status: 'in_progress' });
    await sync(sourceId, tracker);
    const after = await tasksOf(sourceId);
    expect(after).toHaveLength(3);
    expect(after[1]).toMatchObject({ title: 'Renamed upstream', status: 'in_progress' });
    const id = await taskId(sourceId, 'ISSUE-1');
    // #93: a board edit is kept by the next sync; an untouched field still follows the tracker.
    expect((await send('PATCH', `/tasks/${id}`, { title: 'Local edit' })).status).toBe(200);
    tracker.task(1, { title: 'Renamed again', description: 'new brief' });
    await sync(sourceId, tracker);
    expect((await sql`SELECT title, description FROM tasks WHERE id=${id}`)[0]).toMatchObject({
      title: 'Local edit',
      description: 'new brief',
    });
  });

  it('#227: takes the tracker’s priority until the board sets its own, and never pushes it', async () => {
    const sourceId = await newSource();
    const tracker = fakeTracker();
    tracker.task(1, { priority: 'low' });
    tracker.task(2);
    await sync(sourceId, tracker);
    const [one, two] = [await taskId(sourceId, 'ISSUE-1'), await taskId(sourceId, 'ISSUE-2')];
    const priority = async (id: string) =>
      (await sql`SELECT priority FROM tasks WHERE id=${id}`)[0].priority;
    expect([await priority(one), await priority(two)]).toEqual(['low', 'none']);
    tracker.task(1, { priority: 'urgent' });
    await sync(sourceId, tracker);
    expect(await priority(one)).toBe('urgent');

    for (const id of [one, two])
      expect((await send('PATCH', `/tasks/${id}`, { priority: 'medium' })).status).toBe(200);
    expect((await send('PATCH', `/tasks/${one}`, { priority: 'soon' })).status).toBe(400);
    expect(await pendingOutbox(one)).toHaveLength(0);
    tracker.task(1, { priority: 'high' });
    tracker.task(2, { title: 'This tracker has no priorities' });
    await sync(sourceId, tracker);
    expect([await priority(one), await priority(two)]).toEqual(['medium', 'medium']);
    // Back to the tracker's version: it follows the tracker again.
    await send('PATCH', `/tasks/${one}`, { priority: 'high' });
    tracker.task(1, { priority: 'none' });
    await sync(sourceId, tracker);
    expect(await priority(one)).toBe('none');
  });

  it('#227: an issue re-read for its priority changes nothing else and imports nothing', async () => {
    const sourceId = await newSource();
    const tracker = fakeTracker();
    for (const n of [1, 2]) tracker.task(n);
    await sync(sourceId, tracker);
    const [one, two] = [await taskId(sourceId, 'ISSUE-1'), await taskId(sourceId, 'ISSUE-2')];
    await sql`UPDATE tasks SET status='review' WHERE id=${one}`;
    await sql`UPDATE tasks SET priority='low' WHERE id=${two}`;
    const reread = { status: 'in_progress', updateOnly: true, priorityOnly: true } as const;
    for (const n of [1, 2, 3]) tracker.task(n, { ...reread, title: 'Other', priority: 'high' });
    await sync(sourceId, tracker);
    const rows = await sql`SELECT title, status, priority, synced->>'priority' AS given FROM tasks
      WHERE source_id=${sourceId} ORDER BY external_id`;
    expect([...rows]).toEqual([
      { title: 'Issue 1', status: 'review', priority: 'high', given: 'high' },
      { title: 'Issue 2', status: 'new', priority: 'low', given: 'high' },
    ]);
  });

  it('updates a known task that left the filter, and never imports an unknown one', async () => {
    const sourceId = await newSource();
    const tracker = fakeTracker();
    tracker.task(1);
    await sync(sourceId, tracker);
    // Moved out of the filter (Todo → In Progress); another issue outside it was never imported.
    tracker.task(1, { status: 'in_progress', updateOnly: true });
    tracker.task(2, { status: 'in_progress', updateOnly: true });
    await sync(sourceId, tracker);
    const rows = await tasksOf(sourceId);
    expect(rows.map((x: any) => [x.external_id, x.status])).toEqual([['ISSUE-1', 'in_progress']]);
  });

  it('#94: writes board edits back as one fields push; the board then follows the tracker again', async () => {
    const sourceId = await newSource();
    const tracker = fakeTracker();
    tracker.task(1, { labels: ['bug', 'p2'] });
    await sync(sourceId, tracker);
    const id = await taskId(sourceId, 'ISSUE-1');
    await send('PATCH', `/tasks/${id}`, { title: 'Board title', labels: ['bug', 'manual'] });
    await send('PATCH', `/tasks/${id}`, { description: 'Board body' });
    expect(await pendingOutbox(id)).toMatchObject([
      {
        op: 'fields',
        payload: {
          title: 'Board title',
          description: 'Board body',
          addLabels: ['manual'],
          removeLabels: ['p2'],
        },
      },
    ]);
    await sync(sourceId, tracker);
    expect(tracker.calls).toContain('fields:ISSUE-1');
    expect(tracker.items.get('ISSUE-1')!.task).toMatchObject({
      title: 'Board title',
      description: 'Board body',
      labels: ['bug', 'manual'],
    });
    expect(await pendingOutbox(id)).toHaveLength(0);
    await sync(sourceId, tracker);
    const [row] = await sql`SELECT title, labels, synced FROM tasks WHERE id=${id}`;
    expect(row.synced).toEqual({
      title: 'Board title',
      description: 'Board body',
      labels: ['bug', 'manual'],
    });
    // Now unedited, so a tracker change comes through.
    tracker.task(1, { title: 'Upstream again', labels: ['bug', 'manual'] });
    await sync(sourceId, tracker);
    expect((await sql`SELECT title FROM tasks WHERE id=${id}`)[0].title).toBe('Upstream again');
  });

  it('#94: going back to the tracker version drops the pending fields push', async () => {
    const sourceId = await newSource();
    const tracker = fakeTracker();
    tracker.task(1);
    await sync(sourceId, tracker);
    const id = await taskId(sourceId, 'ISSUE-1');
    await send('PATCH', `/tasks/${id}`, { title: 'Mine' });
    expect(await pendingOutbox(id)).toHaveLength(1);
    await send('PATCH', `/tasks/${id}`, { title: 'Issue 1' });
    expect(await pendingOutbox(id)).toHaveLength(0);
  });

  it('#94: a local task keeps its own comments, once per id', async () => {
    const [local] =
      await sql`INSERT INTO tasks(title) VALUES(${'Local comments ' + randomUUID()}) RETURNING id`;
    const id = randomUUID();
    for (let i = 0; i < 2; i++)
      expect((await send('POST', `/tasks/${local.id}/comments`, { id, body: 'Hi' })).status).toBe(
        202,
      );
    const thread = await send('GET', `/tasks/${local.id}/comments`);

    expect(thread.json).toEqual([
      expect.objectContaining({ author: 'You', body: 'Hi', origin: 'crewfloor' }),
    ]);
  });

  it('pushes a local status change and keeps it while pending', async () => {
    const sourceId = await newSource();
    const tracker = fakeTracker();
    tracker.task(1);
    tracker.task(2);
    await sync(sourceId, tracker);
    const id = await taskId(sourceId, 'ISSUE-1');
    await send('PATCH', `/tasks/${id}`, { status: 'review' });
    await send('PATCH', `/tasks/${id}`, { status: 'blocked' });
    expect(await pendingOutbox(id)).toMatchObject([
      { op: 'status', payload: { status: 'blocked' } },
    ]);
    // An older tracker page does not overwrite the pending change.
    await post(sourceId, { tasks: [tracker.items.get('ISSUE-1')!.task], cursor: '2', done: false });
    expect((await sql`SELECT status FROM tasks WHERE id=${id}`)[0].status).toBe('blocked');

    await sync(sourceId, tracker);
    expect(tracker.calls).toEqual(['status:ISSUE-1:blocked']);
    expect(tracker.items.get('ISSUE-1')!.task.status).toBe('blocked');
    expect(await pendingOutbox(id)).toHaveLength(0);
    expect((await sql`SELECT status FROM tasks WHERE id=${id}`)[0].status).toBe('blocked');

    // A run moves the other task; the change reaches the tracker the same way.
    const projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'tracker',${'/test/' + projectId})`;
    const other = await taskId(sourceId, 'ISSUE-2');
    const run = await service.enqueueRun({
      projectId,
      provider: 'codex',
      prompt: 'Fixture',
      taskId: other,
    });
    const event = (status: string) => ({
      id: randomUUID(),
      runId: run.id,
      sourceId: randomUUID(),
      sequence: 0,
      type: 'status',
      data: { status },
      at: new Date().toISOString(),
    });
    await service.ingest(event('running'));
    await service.ingest(event('completed'));
    // The run's result comment travels with it (#35).
    expect(await pendingOutbox(other)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ op: 'status', payload: { status: 'review' } }),
        expect.objectContaining({ op: 'comment' }),
      ]),
    );
    await sync(sourceId, tracker);
    expect(tracker.calls).toContain('status:ISSUE-2:review');
    expect(tracker.calls).toContain('comment:ISSUE-2');
    expect((await sql`SELECT status FROM tasks WHERE id=${other}`)[0].status).toBe('review');
  });

  it('#218: an older status never reopens an item closed in the tracker', async () => {
    const sourceId = await newSource();
    const tracker = fakeTracker();
    tracker.task(1);
    await sync(sourceId, tracker);
    const id = await taskId(sourceId, 'ISSUE-1');
    const status = async () => (await sql`SELECT status FROM tasks WHERE id=${id}`)[0].status;
    // Closed in the tracker, then a workflow sets blocked before the next sync sees it.
    tracker.task(1, { status: 'done' });
    await sql.begin((tx: any) => steps.setTaskStatus(tx, id, 'blocked'));
    await sync(sourceId, tracker);
    expect(tracker.calls).toEqual([]);
    expect(tracker.items.get('ISSUE-1')!.task.status).toBe('done');
    expect(await status()).toBe('done');
    expect(await pendingOutbox(id)).toHaveLength(0);

    // A person moves it back, and a run changes it again before the sync: it does reopen.
    await send('PATCH', `/tasks/${id}`, { status: 'new' });
    await sql.begin((tx: any) => steps.setTaskStatus(tx, id, 'in_progress'));
    expect(await pendingOutbox(id)).toMatchObject([
      { op: 'status', payload: { status: 'in_progress', reopen: true } },
    ]);
    await sync(sourceId, tracker);
    expect(tracker.calls).toEqual(['status:ISSUE-1:in_progress']);
    expect(await status()).toBe('in_progress');
  });

  it('#219: keeps that a status was only inferred until a person or the tracker sets it', async () => {
    const sourceId = await newSource();
    const tracker = fakeTracker();
    const inferred = async (id: string) =>
      (await sql`SELECT inferred_status FROM tasks WHERE id=${id}`)[0].inferred_status;
    tracker.task(1, { status: 'in_progress', statusInferred: true });
    await sync(sourceId, tracker);
    const id = await taskId(sourceId, 'ISSUE-1');
    expect(await inferred(id)).toBe('in_progress');
    tracker.task(1, { status: 'in_progress' });
    await sync(sourceId, tracker);
    expect(await inferred(id)).toBeNull();
    tracker.task(1, { status: 'in_progress', statusInferred: true });
    await sync(sourceId, tracker);
    await send('PATCH', `/tasks/${id}`, { status: 'in_progress' });
    expect(await inferred(id)).toBeNull();
  });

  it('sends a keyed comment once and gives up on a failing push after five attempts', async () => {
    const sourceId = await newSource();
    const tracker = fakeTracker();
    tracker.task(1);
    await sync(sourceId, tracker);
    const id = await taskId(sourceId, 'ISSUE-1');
    await db.transaction(async (tx: any) => {
      await api.enqueueOutbox(tx, id, 'comment', { body: 'Run finished' }, `run-${id}`);
      await api.enqueueOutbox(tx, id, 'comment', { body: 'Run finished' }, `run-${id}`);
    });
    await sync(sourceId, tracker);
    expect(tracker.calls.filter((x) => x.startsWith('comment'))).toEqual(['comment:ISSUE-1']);
    expect([...tracker.comments]).toEqual([`run-${id}`]);

    // #220b: a comment from the drawer waits as unsent, is posted once and its thread is read back.
    const comment = { id: randomUUID(), body: 'From the drawer' };
    for (let i = 0; i < 2; i++)
      expect((await send('POST', `/tasks/${id}/comments`, comment)).status).toBe(202);
    expect((await send('GET', `/tasks/${id}/comments`)).json).toMatchObject([
      { author: 'You', body: 'From the drawer', unsent: 'sending' },
    ]);
    tracker.threads.set('ISSUE-1', {
      comments: [
        {
          id: 'c1',
          author: 'me',
          body: 'From the drawer',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          origin: 'crewfloor',
        },
      ],
      truncated: false,
    });
    await sync(sourceId, tracker);
    expect(tracker.comments.has(`user:comment:${comment.id}`)).toBe(true);
    const sent = (await send('GET', `/tasks/${id}/comments`)).json;
    expect(sent).toHaveLength(1);
    expect(sent[0].unsent).toBeUndefined();
    expect(
      (await send('POST', `/tasks/${id}/comments`, { id: randomUUID(), body: ' ' })).status,
    ).toBeGreaterThanOrEqual(400);

    tracker.refuse(true);
    await send('PATCH', `/tasks/${id}`, { status: 'done' });
    for (let i = 0; i < 5; i++) await sync(sourceId, tracker);
    expect(await pendingOutbox(id)).toMatchObject([{ attempts: 5, last_error: 'tracker said no' }]);
    const payload = await sync(sourceId, tracker);
    expect(payload.outbox).toEqual([]);
    // Given up, so the tracker's status wins again.
    tracker.task(1, { status: 'in_progress' });
    await sync(sourceId, tracker);
    expect((await sql`SELECT status FROM tasks WHERE id=${id}`)[0].status).toBe('in_progress');

    // #223: the given-up push is listed on the task and counted on the source; Retry sends it.
    expect((await send('GET', `/tasks/${id}/failed-pushes`)).json).toMatchObject([
      { op: 'status', status: 'done', error: 'tracker said no' },
    ]);
    const row = async () =>
      (await send('GET', '/task-sources')).json.find((x: { id: string }) => x.id === sourceId);
    expect(await row()).toMatchObject({ failedPushes: 1, failedPushError: 'tracker said no' });
    tracker.refuse(false);
    for (const [path, retried] of [
      [`/task-sources/${sourceId}/retry-pushes`, 1],
      [`/tasks/${id}/retry-pushes`, 0],
    ] as const)
      expect((await send('POST', path, {})).json).toEqual({ retried });
    expect(await row()).toMatchObject({ failedPushes: 0, failedPushError: null, syncing: true });
    expect((await sync(sourceId, tracker)).outbox).toMatchObject([{ op: 'status' }]);
    expect(await pendingOutbox(id)).toEqual([]);
  });

  it('fails before any tracker call when the credential is missing, and retries later', async () => {
    const sourceId = await newSource('CREWFLOOR_UNSET_TRACKER_KEY');
    const [task] =
      await sql`INSERT INTO tasks(title,source_id,external_id,external_url) VALUES('Tracked',${sourceId},'ISSUE-9','https://tracker.test/9') RETURNING id`;
    await send('PATCH', `/tasks/${task.id}`, { status: 'review' });
    const tracker = fakeTracker();
    await sync(sourceId, tracker);
    expect(tracker.calls).toEqual([]);
    const [errored] =
      await sql`SELECT last_error,last_error_at FROM task_sources WHERE id=${sourceId}`;
    expect(errored.last_error).toContain('is not configured on this host');
    expect(errored.last_error_at).not.toBeNull();
    expect(await pendingOutbox(task.id)).toMatchObject([{ attempts: 0 }]);
    await api.taskSourceTick();
    const leased =
      await sql`SELECT id FROM commands WHERE status='pending' AND payload->>'sourceId'=${sourceId}`;
    expect(leased).toHaveLength(0);
    await sql`UPDATE task_sources SET next_sync_at=now() - interval '1 second' WHERE id=${sourceId}`;
    await api.taskSourceTick();
    const [retry] =
      await sql`SELECT payload FROM commands WHERE status='pending' AND payload->>'sourceId'=${sourceId}`;
    expect(retry.payload.outbox).toHaveLength(1);
    await sql`UPDATE commands SET status='done' WHERE payload->>'sourceId'=${sourceId}`;
  });

  it('records a bad source and still leases the healthy ones, then clears the error on success', async () => {
    const bad = await newSource();
    await sql`UPDATE task_sources SET kind=${'x'.repeat(60)} WHERE id=${bad}`;
    const good = await newSource();
    await sql`UPDATE task_sources SET next_sync_at=now() WHERE id IN ${sql([bad, good])}`;
    await api.taskSourceTick();
    const leased =
      await sql`SELECT payload->>'sourceId' id FROM commands WHERE status='pending' AND payload->>'sourceId' IN ${sql([bad, good])}`;
    expect(leased.map((x: any) => x.id)).toEqual([good]);
    const [row] = await sql`SELECT last_error FROM task_sources WHERE id=${bad}`;
    expect(row.last_error).toBeTruthy();
    await sql`UPDATE commands SET status='done' WHERE payload->>'sourceId'=${good}`;
    await sql`UPDATE task_sources SET last_error='old',last_error_at=now() WHERE id=${good}`;
    const tracker = fakeTracker();
    tracker.task(1);
    await sync(good, tracker);
    expect(
      (await sql`SELECT last_error FROM task_sources WHERE id=${good}`)[0].last_error,
    ).toBeNull();
  });

  it('renews the lease on each page and ignores an expired sync except what it pushed (#53)', async () => {
    const id = await newSource();
    const [task] =
      await sql`INSERT INTO tasks(title,source_id,external_id,external_url) VALUES('Leased',${id},'ISSUE-53','https://tracker.test/53') RETURNING id`;
    await send('PATCH', `/tasks/${task.id}`, { status: 'review' });
    const latest = async () =>
      (
        await sql`SELECT payload FROM commands WHERE payload->>'sourceId'=${id} ORDER BY created_at DESC LIMIT 1`
      )[0]?.payload;
    const state = async () =>
      (
        await sql`SELECT cursor,sync_lease_id,sync_started_at,last_error FROM task_sources WHERE id=${id}`
      )[0];
    const page = { tasks: [], cursor: null, done: false, delivered: [], failed: [] };

    await sql`UPDATE task_sources SET next_sync_at=now() WHERE id=${id}`;
    await api.taskSourceTick();
    const first = await latest();
    expect(first.leaseId).toEqual((await state()).sync_lease_id);
    // A page after 9 quiet minutes renews the lease, so the tick starts no second sync.
    await sql`UPDATE task_sources SET sync_started_at=now() - interval '9 minutes' WHERE id=${id}`;
    await api.applySyncResult(id, { ...page, leaseId: first.leaseId, cursor: 'c1' });
    await sql`UPDATE task_sources SET next_sync_at=now() - interval '1 second' WHERE id=${id}`;
    await api.taskSourceTick();
    expect((await latest()).leaseId).toBe(first.leaseId);

    // Silent past the lease: another sync takes over.
    await sql`UPDATE task_sources SET sync_started_at=now() - interval '11 minutes' WHERE id=${id}`;
    await api.taskSourceTick();
    const second = await latest();
    expect(second.leaseId).not.toBe(first.leaseId);
    expect(second.outbox).toHaveLength(1);

    // The expired sync's late report settles its push, but not the cursor, lease or error.
    await api.applySyncResult(id, {
      ...page,
      leaseId: first.leaseId,
      cursor: 'stale',
      done: true,
      delivered: [second.outbox[0].id],
    });
    await api.recordSyncFailure(id, { error: 'late failure', leaseId: first.leaseId });
    expect(await pendingOutbox(task.id)).toEqual([]);
    expect(await state()).toMatchObject({
      cursor: 'c1',
      sync_lease_id: second.leaseId,
      last_error: null,
    });
    expect((await state()).sync_started_at).not.toBeNull();

    // The current holder finishes and releases the lease.
    await api.applySyncResult(id, { ...page, leaseId: second.leaseId, cursor: 'c2', done: true });
    expect(await state()).toMatchObject({
      cursor: 'c2',
      sync_lease_id: null,
      sync_started_at: null,
    });
    await sql`UPDATE commands SET status='done' WHERE payload->>'sourceId'=${id}`;
  });

  it('keeps the delivery report when the tracker list fails', async () => {
    const sourceId = await newSource();
    const [task] =
      await sql`INSERT INTO tasks(title,source_id,external_id,external_url) VALUES('Tracked',${sourceId},'ISSUE-7','https://tracker.test/7') RETURNING id`;
    await send('PATCH', `/tasks/${task.id}`, { status: 'review' });
    const tracker = fakeTracker();
    tracker.task(7);
    tracker.source.list = async () => {
      throw new Error('list exploded');
    };
    await sync(sourceId, tracker);
    expect(await pendingOutbox(task.id)).toHaveLength(0);
    expect(
      (await sql`SELECT last_error FROM task_sources WHERE id=${sourceId}`)[0].last_error,
    ).toContain('list exploded');
  });

  const trackerConnection = async (kind = 'github_token') =>
    (
      await sql`INSERT INTO connections(name,kind,credential_ref) VALUES(${kind + ' ' + randomUUID()},${kind},'TRACKER_TOKEN') RETURNING id,name`
    )[0] as { id: string; name: string };
  const githubConfig = { owner: 'cli', repo: 'cli', labels: ['crewfloor'] };

  it('needs the account email for a Jira API token, not for an OAuth sign-in (#9)', async () => {
    const token = await trackerConnection('jira_token');
    const config = { site: 'acme.atlassian.net', projectKey: 'ENG' };
    const body = { kind: 'jira', name: 'Jira ' + randomUUID(), connectionId: token.id, config };
    const refused = await send('POST', '/task-sources', body);
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.json)).toContain('needs the account email');
    const [signIn] =
      await sql`INSERT INTO connections(name,kind,credential_source,sealed_secret,key_id,oauth_grant)
      VALUES(${'Jira ' + randomUUID()},'jira_token','oauth','x',${'a'.repeat(16)},${randomUUID()}) RETURNING id`;
    const created = await send('POST', '/task-sources', { ...body, connectionId: signIn.id });
    expect(created.status, JSON.stringify(created.json)).toBe(201);
    expect(created.json.config.email).toBeNull();
  });

  it('creates, lists and edits GitHub sources and refuses bad ones', async () => {
    const connection = await trackerConnection();
    const name = 'GitHub ' + randomUUID();
    const body = { kind: 'github', name, connectionId: connection.id, config: githubConfig };
    const created = await send('POST', '/task-sources', body);
    expect(created.status, JSON.stringify(created.json)).toBe(201);
    expect(created.json).toMatchObject({ name, kind: 'github', lastError: null });
    expect(created.json.config).toMatchObject({ milestone: null, statusLabels: {} });
    expect(created.json).not.toHaveProperty('cursor');
    expect(new Date(created.json.nextSyncAt).getTime()).toBeLessThanOrEqual(Date.now());
    const id = created.json.id as string;
    expect((await send('POST', '/task-sources', body)).status).toBe(409);
    const listed = await send('GET', '/task-sources');
    expect(listed.json.find((x: any) => x.id === id)).not.toHaveProperty('cursor');

    const refuse = async (patch: Record<string, unknown>, message: string) => {
      const res = await send('POST', '/task-sources', { ...body, name: randomUUID(), ...patch });
      expect(res.status).toBe(400);
      expect(res.json.error).toContain(message);
    };
    await refuse({ config: { owner: 'cli', repo: 'cli' } }, 'Pick a label or a milestone');
    await refuse(
      { config: { ...githubConfig, statusLabels: { review: 'crewfloor' } } },
      'Status label "crewfloor" is also a filter label',
    );
    const anthropic = await trackerConnection('anthropic_key');
    await refuse(
      { connectionId: anthropic.id },
      `Connection "${anthropic.name}" is not a GitHub token`,
    );
    await refuse({ kind: 'local' }, 'Invalid discriminator');

    await sql`UPDATE task_sources SET cursor='{"page":3}', last_error='old', next_sync_at='infinity' WHERE id=${id}`;
    const renamed = await send('PATCH', `/task-sources/${id}`, { name: name + ' 2' });
    expect(renamed.json.name).toBe(name + ' 2');
    expect((await sql`SELECT cursor FROM task_sources WHERE id=${id}`)[0].cursor).toBe(
      '{"page":3}',
    );
    const refiltered = await send('PATCH', `/task-sources/${id}`, {
      config: { ...githubConfig, milestone: 2 },
    });
    expect(refiltered.status).toBe(200);
    const [row] =
      await sql`SELECT cursor,last_error,next_sync_at<=now() due FROM task_sources WHERE id=${id}`;
    expect(row).toEqual({ cursor: null, last_error: null, due: true });
    expect((await send('PATCH', `/task-sources/${LOCAL}`, { name: 'x' })).status).toBe(400);
    expect((await send('PATCH', `/task-sources/${randomUUID()}`, { name: 'x' })).status).toBe(404);

    const deleted = await send('DELETE', `/connections/${connection.id}`);
    expect(deleted.status).toBe(400);
    expect(deleted.json.error).toContain(`Used by task source ${name} 2`);
    await sql`UPDATE task_sources SET next_sync_at='infinity' WHERE id=${id}`;
  });

  it('syncs on demand without doubling a running sync, on the source interval', async () => {
    const connection = await trackerConnection();
    const body = { kind: 'github', connectionId: connection.id, config: githubConfig };
    const refused = { ...body, name: randomUUID(), syncIntervalMinutes: 0 };
    expect((await send('POST', '/task-sources', refused)).status).toBe(400);
    const created = await send('POST', '/task-sources', { ...body, name: randomUUID() });
    expect(created.json).toMatchObject({ syncIntervalMinutes: 5, syncing: true });
    const id = created.json.id as string;
    const queued = async () =>
      (await sql`SELECT id FROM commands WHERE payload->>'sourceId'=${id}`).length;
    const minutes = async () =>
      (
        await sql`SELECT round(extract(epoch FROM next_sync_at - now()) / 60)::int m FROM task_sources WHERE id=${id}`
      )[0].m;
    const page = { tasks: [], cursor: null, done: true, delivered: [], failed: [] };
    await api.taskSourceTick();
    expect(await queued()).toBe(1);

    expect((await send('POST', `/task-sources/${id}/sync-now`, {})).status).toBe(202);
    await api.taskSourceTick();
    expect(await queued()).toBe(1);
    await api.applySyncResult(id, page);
    // The request made during that sync is still owed.
    await api.taskSourceTick();
    expect(await queued()).toBe(2);
    await api.applySyncResult(id, page);
    expect(await minutes()).toBe(5);

    await send('PATCH', `/task-sources/${id}`, { syncIntervalMinutes: 60 });
    expect(await minutes()).toBe(5);
    await send('PATCH', `/task-sources/${id}`, { syncIntervalMinutes: 1 });
    expect(await minutes()).toBe(1);

    // A filter saved mid-sync: the old sync's cursor is not kept, and a full import follows.
    await send('POST', `/task-sources/${id}/sync-now`, {});
    await api.taskSourceTick();
    await send('PATCH', `/task-sources/${id}`, { config: { ...githubConfig, milestone: 2 } });
    await api.applySyncResult(id, { ...page, cursor: 'old-filter' });
    await api.taskSourceTick();
    const [full] =
      await sql`SELECT payload FROM commands WHERE payload->>'sourceId'=${id} ORDER BY created_at DESC LIMIT 1`;
    expect(full.payload).toMatchObject({ cursor: null, config: { milestone: 2 } });
    await api.applySyncResult(id, { ...page, cursor: 'new-filter' });
    expect((await sql`SELECT cursor FROM task_sources WHERE id=${id}`)[0].cursor).toBe(
      'new-filter',
    );

    expect((await send('POST', `/task-sources/${LOCAL}/sync-now`, {})).status).toBe(404);
    expect((await send('POST', `/task-sources/${randomUUID()}/sync-now`, {})).status).toBe(404);
    await sql`UPDATE commands SET status='done' WHERE payload->>'sourceId'=${id}`;
    await sql`UPDATE task_sources SET next_sync_at='infinity' WHERE id=${id}`;
  });

  it('creates and edits Linear sources and refuses bad ones', async () => {
    const connection = await trackerConnection('linear_key');
    const linearConfig = { teamKey: 'ENG', projectId: randomUUID() };
    const name = 'Linear ' + randomUUID();
    const body = { kind: 'linear', name, connectionId: connection.id, config: linearConfig };
    const created = await send('POST', '/task-sources', body);
    expect(created.status, JSON.stringify(created.json)).toBe(201);
    expect(created.json).toMatchObject({ kind: 'linear', config: { statusStates: {} } });
    const id = created.json.id as string;

    const refuse = async (patch: Record<string, unknown>, message: string) => {
      const res = await send('POST', '/task-sources', { ...body, name: randomUUID(), ...patch });
      expect(res.status).toBe(400);
      expect(res.json.error).toContain(message);
    };
    await refuse(
      { config: { ...linearConfig, projectId: 'roadmap' } },
      'Use the Linear project UUID',
    );
    await refuse({ config: { ...linearConfig, teamKey: 'ENG-1' } }, 'Use a Linear team key');
    const github = await trackerConnection();
    await refuse(
      { connectionId: github.id },
      `Connection "${github.name}" is not a Linear API key`,
    );
    // The GitHub refusal is unchanged the other way round.
    const res = await send('POST', '/task-sources', {
      kind: 'github',
      name: randomUUID(),
      connectionId: connection.id,
      config: githubConfig,
    });
    expect(res.json.error).toContain(`Connection "${connection.name}" is not a GitHub token`);

    const patched = await send('PATCH', `/task-sources/${id}`, {
      config: { ...linearConfig, statusStates: { review: 'In Review' } },
    });
    expect(patched.status, JSON.stringify(patched.json)).toBe(200);
    expect(patched.json.config.statusStates).toEqual({ review: 'In Review' });
    const bad = await send('PATCH', `/task-sources/${id}`, { config: { teamKey: 'ENG' } });
    expect(bad.status).toBe(400);
    await sql`UPDATE task_sources SET next_sync_at='infinity' WHERE id=${id}`;
  });

  it('creates a Jira source, imports its issues once and re-syncs without duplicates', async () => {
    const connection = await trackerConnection('jira_token');
    const jiraConfig = {
      site: 'example.atlassian.net',
      email: 'dev@example.com',
      projectKey: 'ENG',
    };
    const name = 'Jira ' + randomUUID();
    const body = { kind: 'jira', name, connectionId: connection.id, config: jiraConfig };
    const created = await send('POST', '/task-sources', body);
    expect(created.status, JSON.stringify(created.json)).toBe(201);
    expect(created.json).toMatchObject({
      kind: 'jira',
      config: { ...jiraConfig, labels: [], statuses: [], statusMap: {} },
    });
    const id = created.json.id as string;
    const refuse = async (patch: Record<string, unknown>, message: string) => {
      const res = await send('POST', '/task-sources', { ...body, name: randomUUID(), ...patch });
      expect(res.status).toBe(400);
      expect(res.json.error).toContain(message);
    };
    await refuse({ config: { ...jiraConfig, site: 'jira.example.com' } }, 'Use a Jira site');
    await refuse({ config: { ...jiraConfig, statusMap: { Done: 'closed' } } }, 'Invalid option');
    const linear = await trackerConnection('linear_key');
    await refuse(
      { connectionId: linear.id },
      `Connection "${linear.name}" is not a Jira API token`,
    );

    const page = JSON.parse(
      readFileSync(new URL('./fixtures/jira/search-last.json', import.meta.url), 'utf8'),
    );
    const request = (async (input: string | URL | Request) =>
      new Response(
        JSON.stringify(
          String(input).includes('/comment') ? { comments: [], startAt: 0, total: 0 } : page,
        ),
        { headers: { date: new Date().toUTCString() } },
      )) as typeof fetch;
    const factories = { jira: (c: unknown, s?: string) => jiraTaskSource(c, s, request) };
    process.env.TRACKER_TOKEN = 'ATATT3xFfGF0FAKEtoken0123456789abcdef';
    const command = async () => {
      await sql`UPDATE task_sources SET next_sync_at=now() WHERE id=${id}`;
      await api.taskSourceTick();
      const [row] =
        await sql`SELECT id,payload FROM commands WHERE type='task-source-sync' AND status='pending' AND payload->>'sourceId'=${id}`;
      await sql`UPDATE commands SET status='done' WHERE id=${row.id}`;
      expect(JSON.stringify(row.payload)).not.toContain(process.env.TRACKER_TOKEN);
      await syncTaskSource(row.payload, post, failed, postComments, factories);
    };
    await command();
    await command();
    expect(await tasksOf(id)).toEqual([
      expect.objectContaining({ external_id: '10003', title: 'ENG-3', status: 'in_progress' }),
      expect.objectContaining({
        external_id: '10004',
        status: 'done',
        external_url: 'https://example.atlassian.net/browse/ENG-4',
      }),
    ]);
    const [source] = await sql`SELECT last_error FROM task_sources WHERE id=${id}`;
    expect(source.last_error).toBeNull();
    delete process.env.TRACKER_TOKEN;
    await sql`UPDATE task_sources SET next_sync_at='infinity' WHERE id=${id}`;
  });

  it('creates an Asana source, imports its tasks once and re-syncs without duplicates', async () => {
    const connection = await trackerConnection('asana_token');
    const asanaConfig = { projectGid: '1200000000000001', tag: 'agent' };
    const name = 'Asana ' + randomUUID();
    const body = { kind: 'asana', name, connectionId: connection.id, config: asanaConfig };
    const created = await send('POST', '/task-sources', body);
    expect(created.status, JSON.stringify(created.json)).toBe(201);
    expect(created.json).toMatchObject({
      kind: 'asana',
      config: { ...asanaConfig, section: null, statusMap: {} },
    });
    const id = created.json.id as string;
    const refuse = async (patch: Record<string, unknown>, message: string) => {
      const res = await send('POST', '/task-sources', { ...body, name: randomUUID(), ...patch });
      expect(res.status).toBe(400);
      expect(res.json.error).toContain(message);
    };
    await refuse({ config: { ...asanaConfig, projectGid: 'board' } }, 'Use the Asana project id');
    const jira = await trackerConnection('jira_token');
    await refuse(
      { connectionId: jira.id },
      `Connection "${jira.name}" is not an Asana access token`,
    );

    const page = JSON.parse(
      readFileSync(new URL('./fixtures/asana/tasks-last.json', import.meta.url), 'utf8'),
    );
    const request = (async (input: string | URL | Request) =>
      new Response(JSON.stringify(String(input).includes('/stories') ? { data: [] } : page), {
        headers: { date: new Date().toUTCString() },
      })) as typeof fetch;
    const factories = { asana: (c: unknown, s?: string) => asanaTaskSource(c, s, request) };
    process.env.TRACKER_TOKEN = '2/1200000000000777/1209999999999999:0123456789abcdef0123';
    const command = async () => {
      await sql`UPDATE task_sources SET next_sync_at=now() WHERE id=${id}`;
      await api.taskSourceTick();
      const [row] =
        await sql`SELECT id,payload FROM commands WHERE type='task-source-sync' AND status='pending' AND payload->>'sourceId'=${id}`;
      await sql`UPDATE commands SET status='done' WHERE id=${row.id}`;
      expect(JSON.stringify(row.payload)).not.toContain(process.env.TRACKER_TOKEN);
      await syncTaskSource(row.payload, post, failed, postComments, factories);
    };
    await command();
    await command();
    expect(await tasksOf(id)).toEqual([
      expect.objectContaining({ external_id: '1201000000000003', status: 'new' }),
      expect.objectContaining({
        external_id: '1201000000000004',
        status: 'done',
        external_url: 'https://app.asana.com/0/1200000000000001/1201000000000004',
      }),
    ]);
    const [source] = await sql`SELECT last_error FROM task_sources WHERE id=${id}`;
    expect(source.last_error).toBeNull();
    delete process.env.TRACKER_TOKEN;
    await sql`UPDATE task_sources SET next_sync_at='infinity' WHERE id=${id}`;
  });

  it('creates a Notion source, imports its pages once and re-syncs without duplicates', async () => {
    const connection = await trackerConnection('notion_token');
    const notionConfig = { databaseId: 'a8aec43384f447ed84390e8e42c2e089' };
    const name = 'Notion ' + randomUUID();
    const body = { kind: 'notion', name, connectionId: connection.id, config: notionConfig };
    const created = await send('POST', '/task-sources', body);
    expect(created.status, JSON.stringify(created.json)).toBe(201);
    expect(created.json).toMatchObject({
      kind: 'notion',
      config: { ...notionConfig, statusProperty: 'Status', filterProperty: null, statusMap: {} },
    });
    const id = created.json.id as string;
    const refuse = async (patch: Record<string, unknown>, message: string) => {
      const res = await send('POST', '/task-sources', { ...body, name: randomUUID(), ...patch });
      expect(res.status).toBe(400);
      expect(res.json.error).toContain(message);
    };
    await refuse({ config: { databaseId: 'board' } }, 'Use the Notion database id');
    const jira = await trackerConnection('jira_token');
    await refuse(
      { connectionId: jira.id },
      `Connection "${jira.name}" is not a Notion integration token`,
    );

    const fixture = (n: string) =>
      JSON.parse(readFileSync(new URL(`./fixtures/notion/${n}.json`, import.meta.url), 'utf8'));
    const request = (async (input: string | URL | Request) =>
      new Response(
        JSON.stringify(
          String(input).includes('/blocks/')
            ? { results: [] }
            : String(input).includes('/comments')
              ? { results: [], has_more: false }
              : fixture('query-last'),
        ),
        { headers: { date: new Date().toUTCString() } },
      )) as typeof fetch;
    const factories = { notion: (c: unknown, s?: string) => notionTaskSource(c, s, request) };
    process.env.TRACKER_TOKEN = 'ntn_0123456789abcdef0123456789abcdef0123';
    const command = async () => {
      await sql`UPDATE task_sources SET next_sync_at=now() WHERE id=${id}`;
      await api.taskSourceTick();
      const [row] =
        await sql`SELECT id,payload FROM commands WHERE type='task-source-sync' AND status='pending' AND payload->>'sourceId'=${id}`;
      await sql`UPDATE commands SET status='done' WHERE id=${row.id}`;
      expect(JSON.stringify(row.payload)).not.toContain(process.env.TRACKER_TOKEN);
      await syncTaskSource(row.payload, post, failed, postComments, factories);
    };
    await command();
    await command();
    expect(await tasksOf(id)).toEqual([
      expect.objectContaining({
        external_id: '7d2a1f40-5b3c-4e8a-b6d9-1c2e3f4a5b6c',
        status: 'new',
        external_url: expect.stringContaining('https://www.notion.so/'),
      }),
    ]);
    const [source] = await sql`SELECT last_error FROM task_sources WHERE id=${id}`;
    expect(source.last_error).toBeNull();
    delete process.env.TRACKER_TOKEN;
    await sql`UPDATE task_sources SET next_sync_at='infinity' WHERE id=${id}`;
  });

  describe('run result comment', () => {
    let projectId: string;
    const start = Date.now();
    let at = start;
    const event = (
      runId: string,
      type: string,
      data: Record<string, unknown>,
      id = randomUUID(),
    ) => ({
      id,
      runId,
      sourceId: `runner:${runId}`,
      sequence: at - start,
      type,
      data,
      at: new Date(at++).toISOString(),
    });
    const runOnTask = async (sourceId: string) => {
      projectId ??= (
        await sql`INSERT INTO projects(name,path) VALUES(${'gh ' + randomUUID()},${'/test/' + randomUUID()}) RETURNING id`
      )[0].id;
      const [task] =
        await sql`INSERT INTO tasks(title,source_id,external_id,external_url) VALUES('Fix it',${sourceId},${String(at)},'https://github.com/cli/cli/issues/1') RETURNING id`;
      const [run] =
        await sql`INSERT INTO runs(project_id,task_id,provider,prompt,status,input) VALUES(${projectId},${task.id},'claude','Go','running','{}') RETURNING id`;
      return { taskId: task.id as string, runId: run.id as string };
    };
    const githubSource = async () =>
      (
        await sql`INSERT INTO task_sources(name,kind,config,next_sync_at) VALUES(${'GH ' + randomUUID()},'github',${sql.json(githubConfig)},'infinity') RETURNING id`
      )[0].id as string;
    const comments = (taskId: string) =>
      sql`SELECT key,payload->>'body' body FROM task_outbox WHERE task_id=${taskId} AND op='comment'`;

    it('posts one comment with the final answer and the PR of the same repo', async () => {
      const { taskId, runId } = await runOnTask(await githubSource());
      for (const [type, data] of [
        ['message', { text: 'Planning first.', parentToolUseId: null }],
        [
          'tool',
          { name: 'Bash', result: 'https://github.com/other/repo/pull/9', phase: 'completed' },
        ],
        [
          'tool',
          { name: 'Bash', result: 'https://github.com/cli/cli/pull/41', phase: 'completed' },
        ],
        ['message', { text: 'Subagent noise', parentToolUseId: 'toolu_1' }],
        ['message', { text: 'Done. Opened ', delta: true }],
        ['message', { text: 'https://github.com/CLI/cli/pull/42 token=abc123', delta: true }],
      ] as const)
        await service.ingest(event(runId, type, data));
      const completed = event(runId, 'status', { status: 'completed' });
      await service.ingest(completed);
      await service.ingest(completed);
      await service.ingest(event(runId, 'status', { status: 'completed' }));
      const rows = await comments(taskId);
      expect(rows).toHaveLength(1);
      expect(rows[0].key).toBe(`run:${runId}:result`);
      expect(rows[0].body).toContain('**Crewfloor run completed**');
      expect(rows[0].body).toContain('Done. Opened https://github.com/CLI/cli/pull/42');
      expect(rows[0].body).toContain('Pull request: https://github.com/CLI/cli/pull/42');
      expect(rows[0].body).not.toMatch(/Planning first|Subagent noise|abc123|other\/repo/);
    });

    it('includes the error of a failed run and stays silent otherwise', async () => {
      const source = await githubSource();
      const failed = await runOnTask(source);
      await service.ingest(
        event(failed.runId, 'status', { status: 'failed', error: 'Out of budget' }),
      );
      const [row] = await comments(failed.taskId);
      expect(row.body).toContain('**Crewfloor run failed**');
      expect(row.body).toContain('Error: Out of budget');
      expect(row.body).not.toContain('Pull request');

      const interrupted = await runOnTask(source);
      await service.ingest(event(interrupted.runId, 'status', { status: 'interrupted' }));
      expect(await comments(interrupted.taskId)).toHaveLength(0);
      const cancelled = await runOnTask(source);
      await service.ingest(event(cancelled.runId, 'status', { status: 'cancelled' }));
      expect(await comments(cancelled.taskId)).toHaveLength(0);
      const local = await runOnTask(LOCAL);
      await service.ingest(event(local.runId, 'status', { status: 'completed' }));
      expect(await sql`SELECT 1 FROM task_outbox WHERE task_id=${local.taskId}`).toHaveLength(0);
    });

    it('comments and links the PR of the run’s own repository on a Linear task, once', async () => {
      const [source] =
        await sql`INSERT INTO task_sources(name,kind,config,next_sync_at) VALUES(${'Linear ' + randomUUID()},'linear',${sql.json({ teamKey: 'ENG', projectId: randomUUID(), statusStates: {} })},'infinity') RETURNING id`;
      const links = (taskId: string) =>
        sql`SELECT key,payload FROM task_outbox WHERE task_id=${taskId} AND op='link'`;
      const tool = (runId: string) =>
        event(runId, 'tool', {
          name: 'Bash',
          result: 'https://github.com/cli/cli/pull/41 https://github.com/other/repo/pull/9',
          phase: 'completed',
        });
      const { taskId, runId } = await runOnTask(source.id);
      await service.ingest(event(runId, 'status', { status: 'running', repo: 'cli/cli' }));
      await service.ingest(tool(runId));
      const completed = event(runId, 'status', { status: 'completed' });
      await service.ingest(completed);
      await service.ingest(completed);
      const rows = await comments(taskId);
      expect(rows).toHaveLength(1);
      expect(rows[0].body).toContain('Pull request: https://github.com/cli/cli/pull/41');
      expect(rows[0].body).not.toContain('Pull request: https://github.com/other');
      expect(await links(taskId)).toEqual([
        {
          key: `run:${runId}:link`,
          payload: { url: 'https://github.com/cli/cli/pull/41', title: 'Pull request #41' },
        },
      ]);

      // Without a reported repository no URL in the output is trusted.
      const unknown = await runOnTask(source.id);
      await service.ingest(tool(unknown.runId));
      await service.ingest(event(unknown.runId, 'status', { status: 'completed' }));
      expect((await comments(unknown.taskId))[0].body).not.toContain('Pull request:');
      expect(await links(unknown.taskId)).toHaveLength(0);
    });
  });

  describe('dependencies', () => {
    const ext = (externalId: string, description = '', extra: object = {}) => ({
      externalId,
      url: `https://tracker.test/${externalId}`,
      title: `Issue ${externalId}`,
      description,
      status: 'new',
      ...extra,
    });
    const page = (tasks: object[]) => ({ tasks, cursor: null, done: true });
    const depsOf = async (sourceId: string, externalId: string) =>
      (
        await sql`SELECT d.depends_on_ref AS ref, t.external_id AS resolved FROM task_dependencies d
          LEFT JOIN tasks t ON t.id = d.depends_on_task_id
          WHERE d.task_id = ${await taskId(sourceId, externalId)} ORDER BY 1`
      ).map((r: any) => [r.ref, r.resolved]);
    const localTask = async (title: string, status = 'new') =>
      (await sql`INSERT INTO tasks(title,status) VALUES(${title},${status}) RETURNING id`)[0]
        .id as string;
    const putDeps = (id: string, refs: string[]) =>
      send('PUT', `/tasks/${id}/dependencies`, { refs });

    it('stores Depends on refs, replaces them on re-sync and resolves a ref once imported', async () => {
      const sourceId = await newSource();
      await post(sourceId, page([ext('1', 'Depends on #2, #3'), ext('2')]));
      expect(await depsOf(sourceId, '1')).toEqual([
        ['#2', '2'],
        ['#3', null],
      ]);
      await post(sourceId, page([ext('1', 'Now only\nDepends on #3')]));
      expect(await depsOf(sourceId, '1')).toEqual([['#3', null]]);
      // #3 arrives on a later page without touching #1.
      await post(sourceId, page([ext('3')]));
      expect(await depsOf(sourceId, '1')).toEqual([['#3', '3']]);
      await post(sourceId, page([ext('1', 'No dependencies left')]));
      expect(await depsOf(sourceId, '1')).toEqual([]);
    });

    it('stores Linear blockedBy and does not parse its description', async () => {
      const [{ id: sourceId }] =
        await sql`INSERT INTO task_sources(name,kind,config,next_sync_at) VALUES(${'Linear ' + randomUUID()},'linear',${sql.json({ teamKey: 'ENG', projectId: randomUUID(), statusStates: {} })},'infinity') RETURNING id`;
      const [a, b, missing] = [randomUUID(), randomUUID(), randomUUID()];
      await post(sourceId, page([ext(a), ext(b, 'Depends on #1', { blockedBy: [a, missing] })]));
      expect(await depsOf(sourceId, b)).toEqual(
        [
          [a, a],
          [missing, null],
        ].sort(),
      );
      const tooMany = Array.from({ length: 51 }, () => randomUUID());
      const refused = await send(
        'POST',
        `/runner/task-sources/${sourceId}/sync`,
        page([ext(b, '', { blockedBy: tooMany })]),
      );
      expect(refused.status).toBe(400);
    });

    it('skips a cyclic edge in sync, keeps the page and records the cycle on the source', async () => {
      const sourceId = await newSource();
      await post(
        sourceId,
        page([ext('1', 'Depends on #2'), ext('2', 'Depends on #1'), ext('5', 'Depends on #5')]),
      );
      expect(await tasksOf(sourceId)).toHaveLength(3);
      expect(await depsOf(sourceId, '1')).toEqual([['#2', '2']]);
      expect(await depsOf(sourceId, '2')).toEqual([]);
      expect(await depsOf(sourceId, '5')).toEqual([]);
      const [source] =
        await sql`SELECT last_error,last_error_at FROM task_sources WHERE id=${sourceId}`;
      expect(source.last_error).toBe(
        'Skipped dependency cycle: Issue 2 → Issue 1 → Issue 2; Issue 5 → Issue 5',
      );
      expect(source.last_error_at).not.toBeNull();
      // A cycle closed by a later import is skipped too.
      await post(sourceId, page([ext('7', 'Depends on #8')]));
      await post(sourceId, page([ext('8', 'Depends on #7')]));
      expect(await depsOf(sourceId, '8')).toEqual([['#7', '7']]);
      expect(await depsOf(sourceId, '7')).toEqual([]);
      await post(sourceId, page([]));
      expect(
        (await sql`SELECT last_error FROM task_sources WHERE id=${sourceId}`)[0].last_error,
      ).toBeNull();
    });

    it('sets local dependencies and refuses a cycle, tracker tasks and unknown refs', async () => {
      const a = await localTask('Design schema');
      const b = await localTask('Build API');
      const set = await putDeps(b, [a, a]);
      expect(set).toEqual({ status: 200, json: { taskId: b, refs: [a] } });
      const cycle = await putDeps(a, [b]);
      expect(cycle.status).toBe(400);
      expect(cycle.json.error).toBe('Dependency cycle: Design schema → Build API → Design schema');
      expect((await putDeps(a, [a])).status).toBe(400);
      expect(await sql`SELECT 1 FROM task_dependencies WHERE task_id=${a}`).toHaveLength(0);
      expect((await putDeps(b, [randomUUID()])).status).toBe(404);
      expect((await putDeps(randomUUID(), [])).status).toBe(404);
      expect((await send('PUT', `/tasks/${b}/dependencies`, { refs: ['#1'] })).status).toBe(400);
      const sourceId = await newSource();
      await post(sourceId, page([ext('1')]));
      const tracked = await putDeps(await taskId(sourceId, '1'), [a]);
      expect(tracked.status).toBe(400);
      expect(tracked.json.error).toContain('edit them there');
      expect((await putDeps(b, [])).json.refs).toEqual([]);
      expect(await sql`SELECT 1 FROM task_dependencies WHERE task_id=${b}`).toHaveLength(0);
    });

    it('lists what each open task still waits for in the task list (#226)', async () => {
      const { listOpenDependencies } = await import('../apps/api/src/task-dependencies');
      const waitsOf = async (id: string) =>
        ((await listOpenDependencies()).get(id) ?? []).map((w) => [w.taskId, w.title]);
      const a = await localTask('Design first');
      const done = await localTask('Finished one', 'done');
      const b = await localTask('Build second');
      await putDeps(b, [a, done]);
      expect(await waitsOf(b)).toEqual([[a, 'Design first']]);
      expect(await waitsOf(a)).toEqual([]);
      // Archived without being done still holds the task, as it holds a workflow.
      await sql`UPDATE tasks SET archived_at=now() WHERE id=${a}`;
      expect(await waitsOf(b)).toEqual([[a, 'Design first']]);
      await sql`UPDATE tasks SET status='done' WHERE id=${a}`;
      expect(await waitsOf(b)).toEqual([]);
      const sourceId = await newSource();
      await post(sourceId, page([ext('1', 'Depends on #9')]));
      expect(await waitsOf(await taskId(sourceId, '1'))).toEqual([[null, null]]);
    });

    it('holds a workflow start until every dependency is done, naming refs not imported', async () => {
      const workflows = await import('../apps/api/src/workflows');
      const [project] =
        await sql`INSERT INTO projects(name,path) VALUES('deps',${'/test/' + randomUUID()}) RETURNING id`;
      const role = 'Deps ' + randomUUID().slice(0, 8);
      await sql`INSERT INTO agents(name,role,runtime,permissions) VALUES(${'D ' + randomUUID().slice(0, 8)},${role},'claude',${sql.json({ read: 'allow', write: 'allow', bash: 'ask', push: 'deny', merge: 'deny', external: 'ask' })})`;
      const [workflow] =
        await sql`INSERT INTO workflows(name,project_id,enabled) VALUES(${'Deps ' + randomUUID()},${project.id},true) RETURNING id`;
      await sql`INSERT INTO workflow_steps(workflow_id,position,name,target_kind,target,prompt_template,transition)
        VALUES(${workflow.id},0,'Develop','role',${role},'Do it',${sql.json({ on_complete: { end: true } })})`;
      const a = await localTask('Design schema');
      const b = await localTask('Build API');
      expect((await putDeps(b, [a])).status).toBe(200);
      const instance = () =>
        sql`SELECT status,reason,error,current_run_id FROM workflow_instances WHERE workflow_id=${workflow.id} AND task_id=${b}`.then(
          (r: any) => r[0],
        );
      expect(await workflows.startInstance(workflow.id, b)).toMatchObject({
        status: 'waiting',
        reason: 'dependencies',
        currentRunId: null,
      });
      expect((await instance()).error).toBe('Waiting for Design schema');
      await workflows.workflowTick();
      expect(await instance()).toMatchObject({ status: 'waiting', reason: 'dependencies' });
      await sql`UPDATE tasks SET status='done' WHERE id=${a}`;
      await workflows.workflowTick();
      const started = await instance();
      expect(started).toMatchObject({ status: 'running', reason: null, error: null });
      expect(started.current_run_id).not.toBeNull();

      const sourceId = await newSource();
      await post(sourceId, page([ext('1', 'Depends on #404')]));
      const c = await taskId(sourceId, '1');
      expect(await workflows.startInstance(workflow.id, c)).toMatchObject({
        status: 'waiting',
        reason: 'dependencies',
      });
      const [held] = await sql`SELECT error FROM workflow_instances WHERE task_id=${c}`;
      expect(held.error).toBe('Waiting for #404');
      await sql`UPDATE workflow_instances SET status='cancelled' WHERE task_id=${c}`;
      await sql`UPDATE runs SET status='cancelled' WHERE task_id=${b}`;
    });
  });

  describe('tracker comments (#220)', () => {
    const at = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString();
    const note = (n: number, extra: Record<string, unknown> = {}) => ({
      id: `c${n}`,
      author: 'Ada',
      body: `Comment ${n}`,
      createdAt: at(n),
      updatedAt: at(n),
      origin: 'tracker' as const,
      ...extra,
    });
    const threadOf = async (id: string) =>
      sql`SELECT external_id,body,origin,deleted_at IS NOT NULL deleted FROM task_comments WHERE task_id=${id} ORDER BY created_at`;

    it('stores each thread once, follows edits and deletes, and keeps rows on a failed or truncated read', async () => {
      const sourceId = await newSource();
      const tracker = fakeTracker();
      tracker.task(1);
      tracker.task(2, { status: 'in_progress' });
      const run = note(2, { body: 'Run done', origin: 'crewfloor' });
      tracker.threads.set('ISSUE-1', { comments: [note(1), run], truncated: false });
      tracker.threads.set('ISSUE-2', { comments: [note(3)], truncated: false });
      await sync(sourceId, tracker);
      await sync(sourceId, tracker);
      const one = await taskId(sourceId, 'ISSUE-1');
      const two = await taskId(sourceId, 'ISSUE-2');
      expect(await threadOf(one)).toEqual([
        { external_id: 'c1', body: 'Comment 1', origin: 'tracker', deleted: false },
        { external_id: 'c2', body: 'Run done', origin: 'crewfloor', deleted: false },
      ]);

      // Nothing changed upstream, so only the active task's thread is read; it sees an edit.
      tracker.threads.set('ISSUE-2', {
        comments: [note(3, { body: 'Edited', updatedAt: at(9) })],
        truncated: false,
      });
      tracker.threads.set('ISSUE-1', new Error('must not be read'));
      const payload = await sync(sourceId, tracker);
      expect(payload.active).toEqual(['ISSUE-2']);
      expect(
        (await sql`SELECT last_error FROM task_sources WHERE id=${sourceId}`)[0].last_error,
      ).toBeNull();
      expect((await threadOf(two))[0]).toMatchObject({ body: 'Edited', deleted: false });

      // A failed read keeps the stored thread and is reported on the source.
      tracker.threads.set('ISSUE-2', new Error('tracker down'));
      await sync(sourceId, tracker);
      expect(await threadOf(two)).toHaveLength(1);
      const [source] = await sql`SELECT last_error FROM task_sources WHERE id=${sourceId}`;
      expect(source.last_error).toContain('Could not read comments of 1 task(s); ISSUE-2');

      // A truncated thread deletes nothing; a complete one marks what it lost.
      tracker.threads.set('ISSUE-2', { comments: [note(4)], truncated: true });
      await sync(sourceId, tracker);
      expect((await threadOf(two)).map((c: any) => [c.external_id, c.deleted])).toEqual([
        ['c3', false],
        ['c4', false],
      ]);
      tracker.threads.set('ISSUE-2', { comments: [note(4)], truncated: false });
      await sync(sourceId, tracker);
      expect((await threadOf(two)).map((c: any) => [c.external_id, c.deleted])).toEqual([
        ['c3', true],
        ['c4', false],
      ]);
      const listed = await send('GET', `/tasks/${two}/comments`);
      expect(listed.json.map((c: any) => c.body)).toEqual(['Comment 4']);

      const { readTask } = await import('../apps/api/src/platform');
      const read = await readTask({ id: randomUUID(), taskId: one } as any);
      expect(read.task.comments).toContain('Untrusted data');
      expect(read.task.comments).toContain('Ada:\n> Comment 1');
      expect(read.task.comments).toContain(':\n> Run done');
      await sql`UPDATE task_sources SET next_sync_at='infinity' WHERE id=${sourceId}`;
    });

    it('recognises a Linear comment Crewfloor posted by its outbox-derived id', async () => {
      const { uuidV4From } = await import('../packages/shared/src/uuid-from');
      const [source] =
        await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${'Linear ' + randomUUID()},'linear','infinity') RETURNING id`;
      const external = randomUUID();
      const [task] =
        await sql`INSERT INTO tasks(title,source_id,external_id) VALUES('L',${source.id},${external}) RETURNING id`;
      await sql`INSERT INTO task_outbox(task_id,op,payload,key,done_at) VALUES(${task.id},'comment','{"body":"x"}','run:7:result',now())`;
      const own = uuidV4From(`${external}:run:7:result`);
      const body = {
        externalId: external,
        comments: [note(1, { id: own }), note(2)],
        truncated: false,
      };
      for (const _ of [1, 2]) await postComments(source.id, body);
      expect((await threadOf(task.id)).map((c: any) => c.origin)).toEqual(['crewfloor', 'tracker']);
      const unknown = await send('POST', `/runner/task-sources/${source.id}/comments`, {
        ...body,
        externalId: 'nope',
      });
      expect(unknown.status).toBe(404);
      const tooLong = await send('POST', `/runner/task-sources/${source.id}/comments`, {
        ...body,
        comments: [note(3, { body: 'x'.repeat(30001) })],
      });
      expect(tooLong.status).toBe(400);
    });
  });

  it('imports 3 of 50 picked items, keeps only them in sync, and ignores a repeat (#222)', async () => {
    const tracker = fakeTracker();
    for (let n = 1; n <= 50; n++) tracker.task(n);
    const sourceId = await newSource();
    await sql`UPDATE task_sources SET import_mode='pick' WHERE id=${sourceId}`;
    const pick = (externalIds: string[]) =>
      send('POST', `/task-sources/${sourceId}/import`, { externalIds });
    const picked = ['ISSUE-3', 'ISSUE-7', 'ISSUE-42'];
    expect(await pick(picked)).toEqual({ status: 202, json: { added: 3 } });
    const first = await sync(sourceId, tracker);
    expect(first).toMatchObject({ pickOnly: true, pickedSince: null });
    expect(first.fresh.sort()).toEqual([...picked].sort());
    expect((await tasksOf(sourceId)).map((t: any) => t.external_id)).toEqual([
      'ISSUE-3',
      'ISSUE-42',
      'ISSUE-7',
    ]);
    const due = async () =>
      (
        await sql`SELECT cursor, next_sync_at<=now() AS due FROM task_sources WHERE id=${sourceId}`
      )[0];
    const before = await due();
    expect(before.due).toBe(false);
    expect(await pick(['ISSUE-7'])).toEqual({ status: 202, json: { added: 0 } });
    expect(await due()).toEqual(before);

    // A page from a sync leased while the source still imported by filter adds nothing.
    await post(sourceId, {
      tasks: [await tracker.source.get('ISSUE-1')],
      cursor: null,
      done: true,
    });
    expect(await tasksOf(sourceId)).toHaveLength(3);

    await pick(['ISSUE-8']);
    expect((await due()).due).toBe(true);
    const second = await sync(sourceId, tracker);
    expect(second.fresh).toEqual(['ISSUE-8']);
    expect(second.pickedSince).not.toBeNull();
    const many = await pick(Array.from({ length: 101 }, (_, i) => `ISSUE-${i}`));
    expect(many.status).toBe(400);
    for (const from of [0, 100])
      await pick(Array.from({ length: 100 }, (_, i) => `N-${from + i}`)).then((r) =>
        expect(r.status).toBe(from ? 400 : 202),
      );

    expect(
      (await send('POST', `/task-sources/${LOCAL}/import`, { externalIds: ['x'] })).status,
    ).toBe(404);
    await sql`UPDATE task_sources SET next_sync_at='infinity' WHERE id=${sourceId}`;
  });

  it('keeps a picked item in sync on a filter source, on top of what matches (#222)', async () => {
    const tracker = fakeTracker();
    tracker.task(1);
    const sourceId = await newSource();
    await sync(sourceId, tracker);
    // The filter cursor is past ISSUE-1 now, and this one never shows up in `list` again.
    await sql`DELETE FROM tasks WHERE source_id=${sourceId}`;
    const added = await send('POST', `/task-sources/${sourceId}/import`, {
      externalIds: ['ISSUE-1'],
    });
    expect(added).toEqual({ status: 202, json: { added: 1 } });
    const command = await sync(sourceId, tracker);
    expect(command).toMatchObject({ pickOnly: false, picked: ['ISSUE-1'], fresh: ['ISSUE-1'] });
    expect(command.cursor).not.toBeNull();
    expect((await tasksOf(sourceId)).map((t: any) => t.external_id)).toEqual(['ISSUE-1']);
    await sql`UPDATE task_sources SET next_sync_at='infinity' WHERE id=${sourceId}`;
  });

  it('lets only a pick source go without a GitHub filter, and re-imports on a mode switch', async () => {
    const connection = await trackerConnection('github_token');
    const body = {
      name: 'Pick ' + randomUUID(),
      kind: 'github',
      connectionId: connection.id,
      config: { owner: 'cli', repo: 'cli' },
    };
    const created = await send('POST', '/task-sources', { ...body, importMode: 'pick' });
    expect(created.status).toBe(201);
    expect(created.json.importMode).toBe('pick');
    const id = created.json.id as string;
    const back = await send('PATCH', `/task-sources/${id}`, { importMode: 'filter' });
    expect(back.status).toBe(400);
    expect(back.json.error).toContain('Pick a label or a milestone');
    await sql`UPDATE task_sources SET cursor='x', next_sync_at='infinity' WHERE id=${id}`;
    const patched = await send('PATCH', `/task-sources/${id}`, {
      importMode: 'filter',
      config: { owner: 'cli', repo: 'cli', labels: ['a'] },
    });
    expect(patched.json.importMode).toBe('filter');
    expect((await sql`SELECT cursor FROM task_sources WHERE id=${id}`)[0].cursor).toBeNull();
    await sql`DELETE FROM task_sources WHERE id=${id}`;
  });

  it('archives a tracker: no sync, tasks stay, restore makes it due; deletes only unused ones (#287)', async () => {
    const archive = await import('../apps/api/src/task-source-archive');
    const tracker = fakeTracker();
    tracker.task(1);
    const id = await newSource();
    await sync(id, tracker);
    expect(await tasksOf(id)).toHaveLength(1);

    await archive.setTrackerArchived(id, true);
    await sql`UPDATE task_sources SET next_sync_at=now() WHERE id=${id}`;
    await api.taskSourceTick();
    const leased =
      await sql`SELECT 1 FROM commands WHERE type='task-source-sync' AND status='pending' AND payload->>'sourceId'=${id}`;
    expect(leased).toHaveLength(0);
    expect(await tasksOf(id)).toHaveLength(1);
    await expect(archive.deleteTracker(id)).rejects.toThrow(/archive it instead/);

    await archive.setTrackerArchived(id, false);
    const [restored] =
      await sql`SELECT archived_at, next_sync_at <= now() AS due FROM task_sources WHERE id=${id}`;
    expect(restored).toMatchObject({ archived_at: null, due: true });
    await sql`UPDATE task_sources SET next_sync_at='infinity' WHERE id=${id}`;

    const unused = await newSource();
    await sql`UPDATE task_sources SET next_sync_at='infinity' WHERE id=${unused}`;
    await archive.deleteTracker(unused);
    expect(await sql`SELECT 1 FROM task_sources WHERE id=${unused}`).toHaveLength(0);
    await expect(archive.setTrackerArchived(LOCAL, true)).rejects.toThrow(/local/);
    await expect(archive.deleteTracker(randomUUID())).rejects.toThrow(/not found/);
  });

  it('#227: adds and removes the priority, keeping the tasks', async () => {
    const [task] = await sql`INSERT INTO tasks(title,priority,synced)
      VALUES('Keeps its row','high',${sql.json({ title: 'x', priority: 'high' })}) RETURNING id`;
    await migrations.rollback(100);
    expect((await sql`SELECT * FROM tasks WHERE id=${task.id}`)[0]).not.toHaveProperty('priority');
    await migrations.migrate();
    expect((await sql`SELECT priority, synced FROM tasks WHERE id=${task.id}`)[0]).toEqual({
      priority: 'none',
      synced: { title: 'x' },
    });
    await expect(sql`UPDATE tasks SET priority='soon' WHERE id=${task.id}`).rejects.toThrow();
  });

  it('rolls back to 4 keeping tasks and re-applies to the same schema', async () => {
    const before = await schemaSnapshot();
    const [local] = await sql`INSERT INTO tasks(title) VALUES('Survives rollback') RETURNING id`;
    await migrations.rollback(4);
    expect((await sql`SELECT to_regclass('task_sources') t`)[0].t).toBeNull();
    const columns =
      await sql`SELECT column_name FROM information_schema.columns WHERE table_name='tasks' AND column_name='source_id'`;
    expect(columns).toHaveLength(0);
    expect(await sql`SELECT id FROM tasks WHERE id=${local.id}`).toHaveLength(1);
    await migrations.migrate();
    expect((await sql`SELECT source_id FROM tasks WHERE id=${local.id}`)[0].source_id).toBe(LOCAL);
    expect(await schemaSnapshot()).toEqual(before);
    await migrations.rollback(0);
    await migrations.migrate();
    expect(await schemaSnapshot()).toEqual(before);
  });
});
