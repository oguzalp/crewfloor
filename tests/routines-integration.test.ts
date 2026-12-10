import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('Routines on PostgreSQL', () => {
  let sql: any, service: any, projectId: string, agentId: string;
  // Hourly at :00 in Berlin; `now` is injected so the test never waits on the clock.
  const hour = (h: number, m = 0) => new Date(Date.UTC(2027, 2, 1, h, m));
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };

  const online = (at: Date) =>
    sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ lastSeen: at.toISOString() })}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
  const routine = async (nextAt: Date, confirm = false) => {
    const id = randomUUID();
    const data = {
      kind: 'cron',
      cron: '0 * * * *',
      timezone: 'Europe/Berlin',
      launch: { projectId, agentId, prompt: 'Triage the inbox' },
      taskTemplate: { title: 'Daily triage', brief: 'Triage the inbox' },
      confirm,
    };
    await sql`INSERT INTO schedules(id,name,data,next_at,agent_id,confirm) VALUES(${id},'Triage',${sql.json(data)},${nextAt},${agentId},${confirm})`;
    return id;
  };
  const runs = (id: string) =>
    sql`SELECT r.id,r.status,r.reason,r.agent_id,r.task_id,t.title FROM runs r LEFT JOIN tasks t ON t.id=r.task_id WHERE r.schedule_id=${id} ORDER BY r.created_at`;
  const pending = async (runId: string) =>
    (await sql`SELECT id,decision,request FROM approvals WHERE run_id=${runId}`)[0];
  const taskExists = async (taskId: string) =>
    (await sql`SELECT count(*)::int c FROM tasks WHERE id=${taskId}`)[0].c === 1;
  const skipped = async (id: string) =>
    (
      await sql`SELECT count(*)::int c FROM events WHERE type='schedule_skipped' AND data->>'scheduleId'=${id}`
    )[0].c as number;

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    service = await import('../apps/api/src/service');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'routines',${'/test/' + projectId})`;
    agentId = (
      await sql`INSERT INTO agents(name,runtime,permissions) VALUES(${'R ' + randomUUID().slice(0, 8)},'claude',${sql.json(permissions)}) RETURNING id`
    )[0].id;
  });
  beforeEach(async () => {
    await sql`UPDATE schedules SET enabled=false`;
    await sql`DELETE FROM settings WHERE key='killSwitch'`;
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('creates one task and one run per occurrence for its agent', async () => {
    const id = await routine(hour(9));
    for (const [h, m] of [
      [9, 0],
      [9, 30],
    ]) {
      await online(hour(h, m));
      await service.scheduleTick(hour(h, m));
    }
    let rows = await runs(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'queued', reason: null, agent_id: agentId });
    expect(rows[0].title).toBe('Daily triage');
    await sql`UPDATE runs SET status='completed' WHERE schedule_id=${id}`;
    await online(hour(10));
    await service.scheduleTick(hour(10));
    rows = await runs(id);
    expect(rows).toHaveLength(2);
    expect(await skipped(id)).toBe(0);
  });

  it('after three missed occurrences runs exactly one catch-up and records the rest', async () => {
    const id = await routine(hour(9));
    await online(hour(11, 20));
    await service.scheduleTick(hour(11, 20));
    expect(await runs(id)).toHaveLength(1);
    expect(await skipped(id)).toBe(2);
    expect((await sql`SELECT next_at FROM schedules WHERE id=${id}`)[0].next_at).toEqual(hour(12));
    await service.scheduleTick(hour(11, 20));
    expect(await runs(id)).toHaveLength(1);
    expect(await skipped(id)).toBe(2);
  });

  it('keeps the catch-up when the runner is not yet online at the first tick', async () => {
    const id = await routine(hour(9));
    await online(new Date(0));
    await service.scheduleTick(hour(11, 20));
    const rows = await runs(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'queued', title: 'Daily triage' });
    expect(await skipped(id)).toBe(2);
    await service.dispatch(hour(11, 20));
    expect((await runs(id))[0]).toMatchObject({ status: 'queued', reason: 'runner_offline' });
    await sql`UPDATE runs SET status='completed' WHERE schedule_id=${id}`;
  });

  it('with confirm, waits for the approval and never dispatches before it', async () => {
    const id = await routine(hour(9), true);
    await online(hour(9));
    await service.scheduleTick(hour(9));
    const [run] = await runs(id);
    expect(run).toMatchObject({ status: 'queued', reason: 'confirm' });
    const approval = await pending(run.id);
    expect(approval.decision).toBeNull();
    expect(approval.request).toMatchObject({ kind: 'routine', title: 'Run Triage now?' });
    expect(approval.request.expiresAt).toBe(hour(10).toISOString());
    await online(new Date());
    await service.dispatch();
    expect((await runs(id))[0].status).toBe('queued');
    await service.resolveApproval(approval.id, 'allow');
    expect((await runs(id))[0]).toMatchObject({ status: 'queued', reason: null });
    expect(await taskExists(run.task_id)).toBe(true);
    await sql`UPDATE runs SET status='completed' WHERE schedule_id=${id}`;
  });

  it('expires an unanswered confirmation at the next occurrence and asks again', async () => {
    const id = await routine(hour(9), true);
    await online(hour(9));
    await service.scheduleTick(hour(9));
    const [first] = await runs(id);
    await online(hour(10));
    await service.scheduleTick(hour(10));
    const rows = await runs(id);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ status: 'cancelled' });
    expect((await pending(first.id)).decision).toBe('expired');
    expect(rows[1]).toMatchObject({ status: 'queued', reason: 'confirm' });
    await expect(service.resolveApproval((await pending(first.id)).id, 'allow')).rejects.toThrow();
    expect(rows[0].task_id).toBeNull();
    expect(await taskExists(first.task_id)).toBe(false);
    expect(await taskExists(rows[1].task_id)).toBe(true);
    await service.resolveApproval((await pending(rows[1].id)).id, 'deny');
    expect((await runs(id))[1]).toMatchObject({ status: 'cancelled', task_id: null });
    expect(await taskExists(rows[1].task_id)).toBe(false);
  });

  it('keeps the task when another run uses it on expiry, deny and cancel', async () => {
    const id = await routine(hour(9), true);
    // A board launch on the routine's task: a second run that is not part of the schedule.
    const launchOn = (taskId: string) =>
      sql`INSERT INTO runs(project_id,agent_id,task_id,provider,prompt,status,input) VALUES(${projectId},${agentId},${taskId},'claude','Go','completed','{}')`;
    await online(hour(9));
    await service.scheduleTick(hour(9));
    const [expiring] = await runs(id);
    await launchOn(expiring.task_id);
    await online(hour(10));
    await service.scheduleTick(hour(10));
    let rows = await runs(id);
    expect(rows[0]).toMatchObject({ status: 'cancelled', task_id: null });
    expect(await taskExists(expiring.task_id)).toBe(true);

    await launchOn(rows[1].task_id);
    await service.resolveApproval((await pending(rows[1].id)).id, 'deny');
    expect((await runs(id))[1]).toMatchObject({ status: 'cancelled', task_id: null });
    expect(await taskExists(rows[1].task_id)).toBe(true);

    await online(hour(11));
    await service.scheduleTick(hour(11));
    rows = await runs(id);
    await launchOn(rows[2].task_id);
    expect(await service.cancelRun(rows[2].id)).toBe('cancelled');
    expect((await runs(id))[2]).toMatchObject({ status: 'cancelled', task_id: null });
    expect(await taskExists(rows[2].task_id)).toBe(true);
  });

  it('expires a pending confirmation when its schedule is paused or deleted', async () => {
    const id = await routine(hour(9), true);
    await online(hour(9));
    await service.scheduleTick(hour(9));
    const [run] = await runs(id);
    const { expireConfirmations } = await import('../apps/api/src/routines');
    await sql.begin((tx: any) => expireConfirmations(tx, id));
    expect((await runs(id))[0]).toMatchObject({ status: 'cancelled', task_id: null });
    expect((await pending(run.id)).decision).toBe('expired');
    expect(await taskExists(run.task_id)).toBe(false);
  });
});
