import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
const MIN = 60_000;

describe.skipIf(!enabled)('Quiet runs on PostgreSQL (#189)', () => {
  let sql: any, quietTick: any, items: any, projectId: string, channelId: string;
  let clock: number;
  let sequence = 0;

  const setting = (key: string, value: object) =>
    sql`INSERT INTO settings(key,value) VALUES(${key},${sql.json(value)}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
  const runner = (online: boolean) =>
    setting('runner', { lastSeen: new Date(online ? Date.now() + 86400000 : 0).toISOString() });
  const run = async (status = 'running', reason: string | null = null) => {
    const id = randomUUID();
    const at = new Date(clock);
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,reason,input,created_at,updated_at)
      VALUES(${id},${projectId},'claude','s3cret',${status},${reason},'{}',${at},${at})`;
    return id;
  };
  const event = (runId: string) =>
    sql`INSERT INTO events(id,run_id,source_id,sequence,type,data,at)
      VALUES(${randomUUID()},${runId},${'quiet ' + runId},${sequence++},'tool',${sql.json({ name: 'Bash', input: { command: 's3cret' } })},${new Date(clock)})`;
  /** The worker's checks, one a minute. */
  const pass = async (minutes: number) => {
    for (let i = 0; i < minutes; i++) await quietTick((clock += MIN));
  };
  const quiet = async (id: string) =>
    (await sql`SELECT quiet_since FROM runs WHERE id=${id}`)[0].quiet_since?.getTime() ?? null;
  /** What was filed for the webhook since the last question. */
  const told = async () => {
    const seen =
      await sql`SELECT item_id FROM notification_deliveries WHERE channel_id=${channelId} AND state='sent'`;
    await items.fileItems();
    const now = await items.notificationItems(sql, ['needs_you'], new Date(0), {
      channelId,
      state: 'pending',
    });
    await sql`UPDATE notification_deliveries SET state='sent' WHERE channel_id=${channelId}`;
    expect(now.some((x: any) => seen.some((y: any) => y.item_id === x.id))).toBe(false);
    return now;
  };

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    ({ quietTick } = await import('../apps/api/src/quiet-runs'));
    items = await import('../apps/api/src/notification-items');
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'quiet',${'/test/' + projectId})`;
  });
  beforeEach(async () => {
    await sql`UPDATE runs SET status='completed', quiet_since=NULL WHERE status IN ('queued','dispatching','running','waiting_approval')`;
    await sql`UPDATE approvals SET decision='expired', resolved_at=now() WHERE decision IS NULL`;
    await sql`UPDATE ceo_plans SET status='dismissed' WHERE status IN ('proposed','blocked')`;
    await sql`DELETE FROM notification_channels`;
    [{ id: channelId }] =
      await sql`INSERT INTO notification_channels(name,format,address,events,active_since)
      VALUES('Hook','json','x','{needs_you}',now() - interval '1 day') RETURNING id`;
    await sql`DELETE FROM settings WHERE key='quietRuns'`;
    await runner(true);
    // Every test starts ten minutes further on, which the check takes for a sleep.
    clock = clock ? clock + 10 * MIN : Date.now() - 900 * MIN;
    await quietTick(clock);
  });
  afterAll(async () => {
    if (projectId) {
      await sql`UPDATE runs SET status='cancelled' WHERE project_id=${projectId}`;
      await sql`DELETE FROM notification_channels`;
      await sql`DELETE FROM settings WHERE key IN ('quietRuns','runner')`;
    }
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('marks, clears on the next event, and tells each silence once', async () => {
    const id = await run();
    await pass(10);
    await event(id);
    const first = clock;
    await pass(19);
    expect(await quiet(id)).toBeNull();
    await pass(1);
    expect(await quiet(id)).toBe(first);
    const [item, ...rest] = await told();
    expect(rest).toEqual([]);
    expect(item).toMatchObject({ path: `/runs/${id}`, event: 'needs_you' });
    expect(item.title).toMatch(/^A run: no activity for \d/);
    expect(JSON.stringify(item)).not.toContain('s3cret');
    await pass(5);
    expect(await told()).toEqual([]);

    await event(id);
    await pass(1);
    expect(await quiet(id)).toBeNull();
    await pass(20);
    expect(await told()).toHaveLength(1);
    // Nothing is stopped.
    expect((await sql`SELECT status FROM runs WHERE id=${id}`)[0].status).toBe('running');
    expect(await sql`SELECT 1 FROM commands WHERE run_id=${id}`).toHaveLength(0);
    await sql`UPDATE runs SET status='completed' WHERE id=${id}`;
    await pass(1);
    expect(await quiet(id)).toBeNull();
  });

  it('leaves a run alone that waits for an answer or a usage limit', async () => {
    const ids = [
      await run('waiting_approval'),
      await run('queued', 'provider_limit'),
      await run('queued', 'slots_full'),
    ];
    const asking = await run();
    await sql`INSERT INTO approvals(id,run_id,request) VALUES(${randomUUID()},${asking},'{}')`;
    await pass(60);
    for (const id of [...ids, asking]) expect(await quiet(id)).toBeNull();
  });

  it('tells an outage once, however many runs wait, and the next outage again', async () => {
    const waiting = () =>
      Promise.all(Array.from({ length: 5 }, () => run('queued', 'runner_offline')));
    await runner(false);
    await sql`UPDATE runners SET last_seen_at=now() - interval '1 hour' WHERE is_default`;
    await waiting();
    await pass(19);
    expect(await told()).toEqual([]);
    await pass(1);
    const outage = await told();
    expect(outage.map((x: any) => x.title)).toEqual(['The host runner is offline: 5 runs wait']);
    await run('queued', 'runner_offline');
    await pass(25);
    expect(await told()).toEqual([]);

    await sql`UPDATE runs SET status='completed' WHERE status='queued'`;
    await sql`UPDATE runners SET last_seen_at=now() WHERE is_default`;
    await waiting();
    await pass(20);
    expect(await told()).toHaveLength(1);
  });

  it('marks nothing right after a night of sleep, only when the silence goes on', async () => {
    const id = await run();
    await pass(5);
    clock += 120 * MIN;
    await pass(1);
    expect(await quiet(id)).toBeNull();
    await pass(19);
    expect(await quiet(id)).toBeNull();
    await pass(1);
    expect(await quiet(id)).not.toBeNull();
  });

  it('does not count the time its runner was away', async () => {
    const id = await run();
    await runner(false);
    await pass(60);
    expect(await quiet(id)).toBeNull();
    await runner(true);
    await pass(20);
    expect(await quiet(id)).toBeNull();
    await pass(1);
    expect(await quiet(id)).not.toBeNull();
  });

  it('follows the setting, and off clears and tells nothing', async () => {
    const id = await run();
    await setting('quietRuns', { minutes: 5 });
    await pass(5);
    expect(await quiet(id)).not.toBeNull();
    await setting('quietRuns', { minutes: null });
    await pass(1);
    expect(await quiet(id)).toBeNull();
    await pass(60);
    expect(await quiet(id)).toBeNull();
    expect(await told()).toEqual([]);
  });
});
