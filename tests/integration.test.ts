import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
// Integration tests are opt-in and require an isolated database ending in _test.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
describe.skipIf(!enabled)('PostgreSQL durability', () => {
  let sql: any, service: any;
  let projectId: string;
  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    const { migrate } = await import('../apps/api/src/migrate');
    await migrate();
    service = await import('../apps/api/src/service');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'integration',${'/test/' + projectId})`;
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });
  const launch = () => ({
    projectId,
    provider: 'codex',
    prompt: 'Fixture only',
    model: '',
    baseRef: 'HEAD',
    skillIds: [],
  });
  function event(
    runId: string | null,
    type: string,
    data: any,
    id = randomUUID(),
    sourceId = randomUUID(),
    sequence = 0,
  ) {
    return { id, runId, sourceId, sequence, type, data, at: new Date().toISOString() };
  }
  it('deduplicates run creation and event delivery', async () => {
    const id = randomUUID();
    await service.enqueueRun(launch(), id);
    await service.enqueueRun(launch(), id);
    const e = event(id, 'status', { status: 'running' });
    await service.ingest(e);
    await service.ingest(e);
    const [r] = await sql`SELECT count(*)::int count FROM runs WHERE id=${id}`;
    const [v] = await sql`SELECT count(*)::int count FROM events WHERE id=${e.id}`;
    expect(r.count).toBe(1);
    expect(v.count).toBe(1);
    await service.ingest(event(id, 'status', { status: 'completed' }));
    await service.ingest(event(id, 'status', { status: 'running' }));
    expect((await sql`SELECT status FROM runs WHERE id=${id}`)[0].status).toBe('completed');
  });
  it('enforces two global dispatch slots even with concurrent workers', async () => {
    await sql`UPDATE runs SET status='completed'`;
    await sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ lastSeen: new Date().toISOString() })}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    for (let i = 0; i < 4; i++) await service.enqueueRun(launch());
    await Promise.all([service.dispatch(), service.dispatch(), service.dispatch()]);
    expect(
      (await sql`SELECT count(*)::int count FROM runs WHERE status='dispatching'`)[0].count,
    ).toBe(2);
    await sql`UPDATE runs SET status='completed'`;
  });
  it('binds idempotency keys to the continuation session and worktree', async () => {
    const id = randomUUID();
    const continuation = { sessionId: randomUUID(), worktree: '/test/worktree-a' };
    const first = await service.enqueueRun(launch(), id, continuation);
    expect((await service.enqueueRun(launch(), id, continuation)).id).toBe(first.id);
    for (const extra of [
      {},
      { ...continuation, sessionId: randomUUID() },
      { ...continuation, worktree: '/test/worktree-b' },
    ])
      await expect(service.enqueueRun(launch(), id, extra)).rejects.toThrow(
        'Idempotency key conflict',
      );
    const freshId = randomUUID();
    await service.enqueueRun(launch(), freshId);
    await expect(service.enqueueRun(launch(), freshId, continuation)).rejects.toThrow(
      'Idempotency key conflict',
    );
  });
  it('persists approvals and never marks a reviewed task done automatically', async () => {
    const taskId = randomUUID();
    await sql`INSERT INTO tasks(id,title) VALUES(${taskId},'Review fixture')`;
    const run = await service.enqueueRun({ ...launch(), taskId });
    const approvalId = randomUUID();
    await service.ingest(event(run.id, 'approval', { approvalId, toolName: 'Bash' }));
    expect((await sql`SELECT status FROM runs WHERE id=${run.id}`)[0].status).toBe(
      'waiting_approval',
    );
    await service.ingest(event(run.id, 'status', { status: 'completed' }));
    expect((await sql`SELECT status FROM tasks WHERE id=${taskId}`)[0].status).toBe('review');
    expect((await sql`SELECT decision FROM approvals WHERE id=${approvalId}`)[0].decision).toBe(
      'deny',
    );
    await expect(service.resolveApproval(approvalId, 'allow')).rejects.toThrow(
      'Approval already resolved',
    );
    expect(
      (
        await sql`SELECT count(*)::int count FROM commands WHERE run_id=${run.id} AND type='approval'`
      )[0].count,
    ).toBe(0);
  });
  it('resolves an active approval once and never authorizes a finished run', async () => {
    const activeRun = await service.enqueueRun(launch());
    const activeApproval = randomUUID();
    await service.ingest(
      event(activeRun.id, 'approval', { approvalId: activeApproval, toolName: 'Bash' }),
    );
    await service.resolveApproval(activeApproval, 'allow');
    await service.resolveApproval(activeApproval, 'allow');
    expect(
      (
        await sql`SELECT count(*)::int count FROM commands WHERE run_id=${activeRun.id} AND type='approval'`
      )[0].count,
    ).toBe(1);

    const finishedRun = await service.enqueueRun(launch());
    const finishedApproval = randomUUID();
    await service.ingest(
      event(finishedRun.id, 'approval', { approvalId: finishedApproval, toolName: 'Bash' }),
    );
    await sql`UPDATE runs SET status='completed' WHERE id=${finishedRun.id}`;
    await expect(service.resolveApproval(finishedApproval, 'allow')).rejects.toThrow(
      'Run already finished',
    );
    expect(
      (
        await sql`SELECT count(*)::int count FROM commands WHERE run_id=${finishedRun.id} AND type='approval'`
      )[0].count,
    ).toBe(0);
  });
  it('retains skill revisions and rejects stale saves', async () => {
    const slug = 'test-' + randomUUID().slice(0, 8);
    const content = `---\nname: ${slug}\ndescription: Fixture\n---\nFirst`;
    const skill = await service.saveSkill(content);
    const saves = await Promise.allSettled([
      service.saveSkill(content + '\nSecond', skill.id, 1),
      service.saveSkill(content + '\nOther', skill.id, 1),
    ]);
    expect(saves.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const [lost] = saves.filter((x): x is PromiseRejectedResult => x.status === 'rejected');
    const { ConflictError, errorHandler } = await import('../apps/api/src/errors');
    expect(lost.reason).toBeInstanceOf(ConflictError);
    expect(lost.reason.message).toContain('Skill changed since it was opened: v2 is the latest');
    const res: any = { status: (code: number) => ((res.code = code), res), json: () => res };
    errorHandler(lost.reason, {} as any, res, () => {});
    expect(res.code).toBe(409);
    expect(
      (await sql`SELECT count(*)::int count FROM skill_revisions WHERE skill_id=${skill.id}`)[0]
        .count,
    ).toBe(2);
  });
  it('catches up a stale recurring job once and preserves one-time execution and overlap locks', async () => {
    await sql`UPDATE schedules SET enabled=false`;
    const now = new Date();
    const past = new Date(now.getTime() - 3600000);
    const cronId = randomUUID(),
      onceId = randomUUID();
    for (const [id, kind] of [
      [cronId, 'cron'],
      [onceId, 'once'],
    ])
      await sql`INSERT INTO schedules(id,name,data,next_at) VALUES(${id},'fixture',${sql.json({ kind, cron: '* * * * *', timezone: 'Europe/Berlin', launch: launch() })},${past})`;
    await sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ lastSeen: now.toISOString() })}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
    await service.scheduleTick(now);
    expect(
      (await sql`SELECT count(*)::int count FROM runs WHERE schedule_id=${cronId}`)[0].count,
    ).toBe(1);
    expect(
      (await sql`SELECT count(*)::int count FROM runs WHERE schedule_id=${onceId}`)[0].count,
    ).toBe(1);
    await sql`UPDATE settings SET value=${sql.json({ lastSeen: new Date(now.getTime() + 60000).toISOString() })} WHERE key='runner'`;
    await service.scheduleTick(new Date(now.getTime() + 60000));
    await service.scheduleTick(new Date(now.getTime() + 120000));
    expect(
      (await sql`SELECT count(*)::int count FROM runs WHERE schedule_id=${cronId}`)[0].count,
    ).toBe(1);
  });
  it('upserts explicit child sessions without duplicates', async () => {
    const id = randomUUID();
    const parent = randomUUID();
    const run = await service.enqueueRun(launch());
    for (let i = 0; i < 2; i++)
      await service.ingest(
        event(run.id, 'session', {
          nativeId: id,
          provider: 'codex',
          parentId: parent,
          title: 'child',
          status: 'running',
        }),
      );
    const rows = await sql`SELECT * FROM sessions WHERE id=${'codex:' + id}`;
    expect(rows.length).toBe(1);
    expect(rows[0].parent_id).toBe('codex:' + parent);
  });
  it('persists local activity, deduplicates delivery, and prevents history or older hooks from replacing current evidence', async () => {
    for (const provider of ['claude', 'codex', 'cursor']) {
      const nativeId = randomUUID();
      const id = `${provider}:${nativeId}`;
      const d = {
        nativeId,
        provider,
        evidence: 'hook',
        path: '/outside/registered/projects',
        status: 'running',
        activity: 'Using Shell',
      };
      const first = event(null, 'session', d);
      await Promise.all([service.ingest(first), service.ingest(first)]);
      const idle = {
        ...event(null, 'session', {
          ...d,
          status: 'idle',
          activity: 'Response finished',
          message: 'The requested work is ready to review.',
        }),
        at: new Date(Date.now() + 1000).toISOString(),
      };
      await service.ingest(idle);
      await service.ingest({
        ...event(null, 'session', { ...d, evidence: 'history', status: 'unknown' }),
        at: new Date(Date.now() + 2000).toISOString(),
      });
      await service.ingest({
        ...event(null, 'session', d),
        at: new Date(Date.now() - 10000).toISOString(),
      });
      const [row] = await sql`SELECT * FROM sessions WHERE id=${id}`;
      expect(row.status).toBe('idle');
      expect(row.evidence).toBe('hook');
      expect(row.managed).toBe(false);
      expect(row.path).toBe(d.path);
      expect(row.data.activities).toHaveLength(2);
      expect(row.data.activities[1].activity).toBe('Response finished');
      expect(row.data.activities[1].message).toBe('The requested work is ready to review.');
    }
  });
  it('starts the tail cursor just before the N newest events', async () => {
    await sql`DELETE FROM events`;
    const ids = Array.from({ length: 5 }, () => randomUUID());
    const cursors: number[] = [];
    for (const id of ids) {
      await service.ingest(event(null, 'status', { status: 'running' }, id));
      cursors.push(Number((await sql`SELECT cursor FROM events WHERE id=${id}`)[0].cursor));
    }
    expect(await service.tailStartCursor(2)).toBe(cursors[2]);
    expect(await service.tailStartCursor(5)).toBe(0);
    expect(await service.tailStartCursor(50)).toBe(0);
  });
});
