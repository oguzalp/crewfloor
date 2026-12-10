import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Kill switch on PostgreSQL', () => {
  let sql: any, service: any, server: Server, base: string, projectId: string;
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };

  const department = async () =>
    (
      await sql`INSERT INTO departments(name) VALUES(${'K ' + randomUUID().slice(0, 8)}) RETURNING id`
    )[0].id as string;
  const agent = async (departmentId: string | null = null) =>
    (
      await sql`INSERT INTO agents(name,runtime,permissions,department_id) VALUES(${'K ' + randomUUID().slice(0, 8)},'claude',${sql.json(permissions)},${departmentId}) RETURNING id`
    )[0].id as string;
  // Before 2030: usage-integration deletes runs it finds in its 2030+ report windows.
  let created = Date.parse('2028-01-01T00:00:00Z');
  const run = async (agentId: string | null, status = 'queued') => {
    const id = randomUUID();
    created += 1000;
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,input,agent_id,created_at)
      VALUES(${id},${projectId},'claude','kill switch fixture',${status},${sql.json({ projectId })},${agentId},${new Date(created).toISOString()})`;
    return id;
  };
  const status = async (id: string) =>
    (await sql`SELECT status FROM runs WHERE id=${id}`)[0].status as string;
  const commands = async (id: string, type: string) =>
    (await sql`SELECT count(*)::int c FROM commands WHERE run_id=${id} AND type=${type}`)[0]
      .c as number;
  const send = async (body: unknown) => {
    const res = await fetch(base + '/kill-switch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };
  const schedule = async (kind: 'cron' | 'once', agentId: string, nextAt: Date) => {
    const id = randomUUID();
    const launch = { projectId, agentId, prompt: 'scheduled fixture' };
    await sql`INSERT INTO schedules(id,name,data,next_at) VALUES(${id},'kill fixture',${sql.json({ kind, cron: '* * * * *', timezone: 'Europe/Berlin', launch })},${nextAt})`;
    return id;
  };
  const scheduledRuns = async (id: string) =>
    (await sql`SELECT count(*)::int c FROM runs WHERE schedule_id=${id}`)[0].c as number;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    service = await import('../apps/api/src/service');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'kill switch',${'/test/' + projectId})`;
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    app.use('/api/v1', (await import('../apps/api/src/kill-switch')).killSwitchRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  beforeEach(async () => {
    // Two global slots: leave none taken by runs from other tests.
    await sql`UPDATE runs SET status='completed' WHERE status IN ('queued','dispatching','running','waiting_approval')`;
    await sql`DELETE FROM settings WHERE key='killSwitch'`;
    await sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ lastSeen: new Date().toISOString() })}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
  });
  afterAll(async () => {
    server?.close();
    // Other suites dispatch on this database: never leave the queue paused.
    await sql`DELETE FROM settings WHERE key='killSwitch'`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('holds everything while all is paused, then dispatches after resume', async () => {
    const id = await run(null);
    expect((await send({ scope: 'all', action: 'pause' })).json.state.all).toBe(true);
    await service.dispatch();
    expect(await status(id)).toBe('queued');
    expect(await commands(id, 'launch')).toBe(0);
    expect(
      (await sql`SELECT count(*)::int c FROM budget_reservations WHERE run_id=${id}`)[0].c,
    ).toBe(0);
    await send({ scope: 'all', action: 'resume' });
    await service.dispatch();
    expect(await status(id)).toBe('dispatching');
  });

  it('skips a paused agent or department while other runs take the slots', async () => {
    const dept = await department();
    const [paused, inDept, free] = [await agent(), await agent(dept), await agent()];
    const [a, b, c] = [await run(paused), await run(inDept), await run(free)];
    await send({ scope: 'agent', id: paused, action: 'pause' });
    await send({ scope: 'department', id: dept, action: 'pause' });
    await service.dispatch();
    expect([await status(a), await status(b), await status(c)]).toEqual([
      'queued',
      'queued',
      'dispatching',
    ]);
    await send({ scope: 'agent', id: paused, action: 'resume' });
    await service.dispatch();
    expect(await status(a)).toBe('dispatching');
    expect(await status(b)).toBe('queued');
  });

  it('skips a held cron fire and keeps a held one-time schedule due until resume', async () => {
    await sql`UPDATE schedules SET enabled=false`;
    const a = await agent();
    const now = new Date();
    const cron = await schedule('cron', a, new Date(now.getTime() - 30000));
    const once = await schedule('once', a, new Date(now.getTime() - 30000));
    await send({ scope: 'agent', id: a, action: 'pause' });
    await service.scheduleTick(now);
    expect([await scheduledRuns(cron), await scheduledRuns(once)]).toEqual([0, 0]);
    const [cronRow] = await sql`SELECT next_at FROM schedules WHERE id=${cron}`;
    expect(cronRow.next_at.getTime()).toBeGreaterThan(now.getTime());
    expect((await sql`SELECT enabled FROM schedules WHERE id=${once}`)[0].enabled).toBe(true);
    await send({ scope: 'agent', id: a, action: 'resume' });
    await service.scheduleTick(now);
    expect(await scheduledRuns(once)).toBe(1);
    expect((await sql`SELECT enabled FROM schedules WHERE id=${once}`)[0].enabled).toBe(false);
  });

  it('stops a department: cancels queued, signals active, leaves others alone', async () => {
    const dept = await department();
    const [inDept, outside] = [await agent(dept), await agent()];
    const queued = await run(inDept);
    const approval = randomUUID();
    await sql`INSERT INTO approvals(id,run_id,request) VALUES(${approval},${queued},${sql.json({ title: 'x' })})`;
    const running = await run(inDept, 'running');
    const waiting = await run(inDept, 'waiting_approval');
    const other = await run(outside, 'running');
    const { status: code, json } = await send({ scope: 'department', id: dept, action: 'stop' });
    expect(code).toBe(200);
    expect(json).toMatchObject({ cancelled: 1, signalled: 2, failed: [] });
    expect(json.state.departments).toEqual([dept]);
    expect(await status(queued)).toBe('cancelled');
    expect((await sql`SELECT decision FROM approvals WHERE id=${approval}`)[0].decision).toBe(
      'deny',
    );
    expect([await commands(running, 'cancel'), await commands(waiting, 'cancel')]).toEqual([1, 1]);
    expect(await commands(other, 'cancel')).toBe(0);
    expect(await status(other)).toBe('running');
  });

  it('stop all reaches more than the 200 runs in /state', async () => {
    const ids = [];
    for (let i = 0; i < 205; i++) ids.push(await run(null));
    const { json } = await send({ scope: 'all', action: 'stop' });
    expect(json.cancelled).toBe(205);
    expect(
      (
        await sql`SELECT count(*)::int c FROM runs WHERE id IN ${sql(ids)} AND status='cancelled'`
      )[0].c,
    ).toBe(205);
  });

  it('keeps both of two concurrent pauses', async () => {
    const [a, b] = [await agent(), await agent()];
    await Promise.all([
      send({ scope: 'agent', id: a, action: 'pause' }),
      send({ scope: 'agent', id: b, action: 'pause' }),
    ]);
    const [row] = await sql`SELECT value FROM settings WHERE key='killSwitch'`;
    expect([...row.value.agents].sort()).toEqual([a, b].sort());
  });

  it('is idempotent, 404s an unknown target and 400s a malformed body', async () => {
    const a = await agent();
    await send({ scope: 'agent', id: a, action: 'pause' });
    expect((await send({ scope: 'agent', id: a, action: 'pause' })).json.state.agents).toEqual([a]);
    expect((await send({ scope: 'all', action: 'resume' })).json.state.all).toBe(false);
    expect((await send({ scope: 'agent', id: randomUUID(), action: 'pause' })).status).toBe(404);
    expect((await send({ scope: 'department', id: randomUUID(), action: 'stop' })).status).toBe(
      404,
    );
    const bad = await send({ scope: 'agent', action: 'pause' });
    expect(bad.status).toBe(400);
    expect(bad.json.issues.length).toBeGreaterThan(0);
  });

  it('cancelRun keeps the cancel route semantics', async () => {
    const done = await run(null, 'completed');
    expect(await service.cancelRun(done)).toBe('finished');
    expect(await commands(done, 'cancel')).toBe(0);
    await expect(service.cancelRun(randomUUID())).rejects.toThrow('Run not found');
  });
});
