import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Finished tasks of a workflow on PostgreSQL (#239)', () => {
  let sql: any, server: any, base: string, projectId: string, workflowId: string, stepId: string;
  const get = async (path: string) => {
    const res = await fetch(base + path);
    return { status: res.status, body: await res.json() };
  };
  const finished = async (query = '') =>
    (await get(`/workflows/${workflowId}/finished${query}`)).body;
  const titles = (page: any) => page.tasks.map((t: any) => t.title);
  const task = async (title: string, url: string | null = null) =>
    (await sql`INSERT INTO tasks(title,external_url) VALUES(${title},${url}) RETURNING id`)[0]
      .id as string;
  /** An instance created and last changed `hoursAgo`. */
  const instance = async (taskId: string, status: string, hoursAgo: number) =>
    (
      await sql`INSERT INTO workflow_instances(workflow_id,task_id,current_step_id,status,created_at,updated_at)
        VALUES(${workflowId},${taskId},${stepId},${status},
          now() - ${hoursAgo} * interval '1 hour', now() - ${hoursAgo} * interval '1 hour')
        RETURNING id`
    )[0].id as string;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'finished',${'/test/' + projectId})`;
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    app.use('/api/v1', (await import('../apps/api/src/workflow-routes')).workflowRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
    const created = await fetch(base + '/workflows', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Finished ' + randomUUID().slice(0, 8),
        projectId,
        steps: [
          {
            name: 'Develop',
            targetKind: 'role',
            target: 'Nobody',
            promptTemplate: 'Fixture',
            transition: { on_complete: { end: true } },
          },
        ],
      }),
    });
    const workflow = await created.json();
    workflowId = workflow.id;
    stepId = workflow.steps[0].id;
  });
  afterAll(async () => {
    server?.close();
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('counts nothing for a workflow that never ran', async () => {
    expect((await get(`/workflows/${workflowId}`)).body.finished).toEqual({ count: 0, last: null });
    expect(await finished()).toEqual({ total: 0, tasks: [], nextCursor: null });
  });

  it('keeps open and finished tasks apart, one row per task', async () => {
    const [done, again, reopened] = [
      await task('Tax column', 'https://linear.app/acme/issue/WEB-101/tax-column'),
      await task('100% width table'),
      await task('Runs once more'),
    ];
    await instance(done, 'done', 30);
    const first = await instance(again, 'cancelled', 60);
    const second = await instance(again, 'done', 2);
    await instance(reopened, 'done', 90);
    const open = await instance(reopened, 'running', 1);

    // The task that runs again is open, not finished.
    const listed = (await get('/workflows')).body.find((w: any) => w.id === workflowId);
    expect(listed.finished).toMatchObject({
      count: 2,
      last: { taskId: again, title: '100% width table', status: 'done' },
    });
    const page = await finished();
    expect(page.total).toBe(2);
    expect(titles(page)).toEqual(['100% width table', 'Tax column']);
    expect(page.tasks[0]).toMatchObject({ id: second, earlier: [{ id: first }] });
    expect(page.tasks[1].earlier).toEqual([]);

    const openOnly = (await get(`/workflows/${workflowId}/instances?state=open`)).body;
    expect(openOnly.map((x: any) => x.id)).toEqual([open]);
    expect((await get(`/workflows/${workflowId}/instances`)).body).toHaveLength(5);
    expect((await get(`/workflows/${workflowId}/instances?state=closed`)).status).toBe(400);
  });

  it('searches by title, number and id, and filters by result and time', async () => {
    await instance(await task('Stopped one'), 'cancelled', 24 * 10);
    expect(titles(await finished('?q=TAX'))).toEqual(['Tax column']);
    expect(titles(await finished('?q=web-101'))).toEqual(['Tax column']);
    const [{ id }] = await sql`SELECT id FROM tasks WHERE title='Stopped one'`;
    expect(titles(await finished(`?q=${id.slice(0, 8)}`))).toContain('Stopped one');
    // `%` and `_` are plain characters.
    expect(titles(await finished('?q=100%25'))).toEqual(['100% width table']);
    expect((await finished('?q=x_c')).total).toBe(0);
    expect(titles(await finished('?status=cancelled'))).toEqual(['Stopped one']);
    expect(titles(await finished('?days=1'))).toEqual(['100% width table']);
    expect((await finished('?days=7')).total).toBe(2);
    expect((await get(`/workflows/${workflowId}/finished?limit=0`)).status).toBe(400);
  });

  it('pages without a gap or a repeat, also for tasks that finished at the same moment', async () => {
    const same = await Promise.all(['A', 'B', 'C', 'D'].map((n) => task(`Same moment ${n}`)));
    for (const id of same) await instance(id, 'done', 0);
    await sql`UPDATE workflow_instances SET updated_at='2026-01-01 00:00:00.123456+00'
      WHERE task_id IN ${sql(same)}`;
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let n = 0; n < 5; n++) {
      const page: any = await finished(`?q=same&limit=1${cursor ? `&cursor=${cursor}` : ''}`);
      expect(page.total).toBe(4);
      seen.push(...page.tasks.map((t: any) => t.taskId));
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    expect([...seen].sort()).toEqual([...same].sort());
  });

  it('returns one instance with its hand-offs, and only of its own workflow', async () => {
    const [{ id }] = await sql`SELECT id FROM workflow_instances
      WHERE workflow_id=${workflowId} AND status='cancelled' LIMIT 1`;
    await sql`INSERT INTO handoffs(instance_id,to_step_id,reason) VALUES(${id},${stepId},'start')`;
    const one = await get(`/workflows/${workflowId}/instances/${id}`);
    expect(one.body).toMatchObject({ id, status: 'cancelled', handoffs: [{ toStepId: stepId }] });
    expect((await get(`/workflows/${randomUUID()}/instances/${id}`)).status).toBe(404);
    expect((await get(`/workflows/${randomUUID()}/finished`)).status).toBe(404);
  });
});
