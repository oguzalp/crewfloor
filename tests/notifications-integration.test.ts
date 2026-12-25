import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Notifications on PostgreSQL (#179)', () => {
  let sql: any, delivery: any, channels: any, items: any, config: any, server: http.Server;
  let base: string, projectId: string, agentId: string;
  let answer = 200;
  let got: any[] = [];
  const SECRET = 'rm -rf /srv/s3cret';

  const add = (more: object = {}) =>
    channels.createNotificationChannel({
      name: 'Hook',
      format: 'json',
      address: `${base}/hook-s3cret`,
      ...more,
    });
  const run = async (status = 'running', more: { input?: object } = {}) => {
    const id = randomUUID();
    const [task] = await sql`INSERT INTO tasks(title) VALUES('Fix login') RETURNING id`;
    await sql`INSERT INTO runs(id,project_id,task_id,provider,prompt,status,input,agent_id,error)
      VALUES(${id},${projectId},${task.id},'claude',${SECRET},${status},${sql.json(more.input ?? {})},${agentId},${SECRET})`;
    return id;
  };
  const ask = async (runId?: string, request: object = {}) => {
    const id = randomUUID();
    const body = { toolName: 'Bash', input: { command: SECRET }, title: SECRET, ...request };
    await sql`INSERT INTO approvals(id,run_id,request) VALUES(${id},${runId ?? (await run())},${sql.json(body)})`;
    return id;
  };
  /** One worker tick after the wait for others is over. */
  const tick = async () => {
    await items.fileItems();
    await sql`UPDATE notification_deliveries SET created_at=created_at - interval '5 seconds' WHERE state='pending'`;
    const due = await delivery.notificationTick();
    await Promise.all(due.map((id: string) => delivery.deliverNotifications(id)));
  };
  const states = async () =>
    (await sql`SELECT state FROM notification_deliveries ORDER BY created_at`).map(
      (x: any) => x.state,
    );
  const listed = async () => (await channels.listNotificationChannels()).channels;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    ({ config } = await import('../apps/api/src/config'));
    config.secretKey = randomBytes(32).toString('base64');
    delivery = await import('../apps/api/src/notification-delivery');
    channels = await import('../apps/api/src/notification-channels');
    items = await import('../apps/api/src/notification-items');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'notify',${'/test/' + projectId})`;
    const permissions = { read: 'allow', write: 'allow', bash: 'ask', push: 'deny', merge: 'deny' };
    [{ id: agentId }] = await sql`INSERT INTO agents(name,role,runtime,permissions)
      VALUES('Ada','Notified','claude',${sql.json({ ...permissions, external: 'ask' })}) RETURNING id`;
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (x) => (body += x));
      req.on('end', () => {
        got.push(JSON.parse(body));
        res.writeHead(answer).end('hook-s3cret');
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  beforeEach(async () => {
    await sql`DELETE FROM notification_channels`;
    got = [];
    answer = 200;
  });
  afterAll(async () => {
    server?.close();
    if (projectId) {
      await sql`DELETE FROM notification_channels`;
      await sql`UPDATE approvals SET decision='expired', resolved_at=now()
        WHERE run_id IN (SELECT id FROM runs WHERE project_id=${projectId}) AND decision IS NULL`;
      await sql`UPDATE runs SET status='cancelled' WHERE project_id=${projectId}`;
    }
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('sends ten requests as one message, once, also after a restart', async () => {
    await ask();
    await add();
    for (let i = 0; i < 10; i++) await ask();
    await items.fileItems();
    // The first one waits for others.
    expect(await delivery.notificationTick()).toEqual([]);
    await tick();
    await tick();
    expect(got).toHaveLength(1);
    // Not the request from before the webhook was there.
    expect(got[0].title).toBe('10 items need you');
    expect(got[0].items).toHaveLength(10);
    expect(got[0].items[0]).toMatchObject({ agent: 'Ada', task: 'Fix login', event: 'needs_you' });
    expect(JSON.stringify(got)).not.toContain('s3cret');
    expect((await listed())[0]).toMatchObject({ lastSentAt: expect.any(String), lastError: null });
  });

  it('sends nothing for a request answered before sending', async () => {
    await add();
    const id = await ask();
    await items.fileItems();
    await sql`UPDATE approvals SET decision='allow' WHERE id=${id}`;
    await tick();
    expect(got).toEqual([]);
    expect(await states()).toEqual(['skipped']);
  });

  it('tells about the events that were picked', async () => {
    await add({ events: ['run_failed'] });
    await add({ name: 'All', events: ['run_failed', 'run_done', 'workflow_done', 'needs_you'] });
    await run('failed');
    await run('interrupted');
    await run('completed');
    // A merge step ends in a card or moves on; its run is not told.
    await run('failed', { input: { merge: {} } });
    // Told once: as the card.
    const stopped = await run('failed');
    await ask(stopped, { kind: 'workflow', action: 'step_failed', stepName: 'Build' });
    const [w] =
      await sql`INSERT INTO workflows(name,project_id) VALUES(${'Ship ' + randomUUID()},${projectId}) RETURNING id, name`;
    const [task] = await sql`INSERT INTO tasks(title) VALUES('Done task') RETURNING id`;
    await sql`INSERT INTO workflow_instances(workflow_id,task_id,status) VALUES(${w.id},${task.id},'done')`;
    const waiting = await run('failed');
    const [other] = await sql`INSERT INTO tasks(title) VALUES('Waits') RETURNING id`;
    await sql`INSERT INTO workflow_instances(workflow_id,task_id,status,reason,current_run_id)
      VALUES(${w.id},${other.id},'waiting','checks',${waiting})`;
    await tick();
    const titles = got
      .map((x) => x.items.map((i: any) => i.title).sort())
      .sort((a, b) => a.length - b.length);
    expect(titles).toEqual([
      ['Ada: run failed', 'Ada: run failed', 'Ada: run was interrupted'],
      [
        'Ada: run failed',
        'Ada: run finished',
        'Ada: run was interrupted',
        'Step “Build” stopped and needs you',
        `Workflow “${w.name}” finished`,
      ],
    ]);
    expect(JSON.stringify(got)).not.toContain('s3cret');
    await sql`UPDATE workflow_instances SET status='cancelled' WHERE workflow_id=${w.id}`;
  });

  it('tries three times, shows why, and never the address', async () => {
    await add();
    answer = 500;
    await ask();
    for (let i = 0; i < 5; i++) {
      await sql`UPDATE notification_deliveries SET next_at=now()`;
      await tick();
    }
    expect(got).toHaveLength(3);
    expect(await states()).toEqual(['failed']);
    const [row] = await listed();
    expect(row.lastError).toBe('The address answered HTTP 500');
    expect(JSON.stringify(await listed())).not.toContain('hook-s3cret');
  });

  it('waits between tries and does not repeat a message cut off while sending', async () => {
    const { id } = await add();
    answer = 500;
    await ask();
    await tick();
    await tick();
    expect(got).toHaveLength(1);
    await sql`UPDATE notification_deliveries SET state='sending', next_at=now() - interval '3 minutes' WHERE channel_id=${id}`;
    answer = 200;
    await tick();
    expect(got).toHaveLength(1);
    expect((await listed())[0].lastError).toContain('not sent again');
  });

  it('sends nothing old when it is turned on again or gets another event', async () => {
    const { id } = await add({ events: ['needs_you'] });
    await channels.updateNotificationChannel(id, { enabled: false });
    await ask();
    await tick();
    await channels.updateNotificationChannel(id, { enabled: true });
    await run('failed');
    // The open request is still owed; the failed run is from before its event was picked.
    await ask();
    await channels.updateNotificationChannel(id, { events: ['needs_you', 'run_failed'] });
    await tick();
    expect(got.map((x) => x.title)).toEqual(['Ada asks for permission to run a command']);
    expect(await states()).toEqual(['sent']);
  });

  it('keeps the address sealed, changes it only when given one, and tests it', async () => {
    const { id, ...view } = await add();
    expect(view).not.toHaveProperty('address');
    const [{ address }] = await sql`SELECT address FROM notification_channels WHERE id=${id}`;
    expect(address.toString('latin1')).not.toContain('hook');
    await channels.updateNotificationChannel(id, { name: 'Renamed' });
    expect(await channels.testNotificationChannel(id)).toEqual({ ok: true, error: null });
    expect(got[0].title).toBe('Crewfloor can reach you here');
    answer = 404;
    expect((await channels.testNotificationChannel(id)).error).toContain('404');
    await expect(
      channels.updateNotificationChannel(id, { address: 'http://8.8.8.8/x' }),
    ).rejects.toThrow('https');
    await expect(
      channels.updateNotificationChannel(id, { format: 'ntfy', address: `${base}/` }),
    ).rejects.toThrow('topic');
    await channels.deleteNotificationChannel(id);
    await expect(channels.testNotificationChannel(id)).rejects.toThrow('not found');
  });

  it('adds none without the key', async () => {
    const key = config.secretKey;
    config.secretKey = '';
    try {
      await expect(add()).rejects.toThrow('CREWFLOOR_SECRET_KEY');
      expect(await channels.listNotificationChannels()).toEqual({ canStore: false, channels: [] });
    } finally {
      config.secretKey = key;
    }
  });
});
