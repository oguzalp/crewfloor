import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
// Integration tests are opt-in and require an isolated database ending in _test.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('run events and session (#221)', () => {
  let sql: any, api: typeof import('../apps/api/src/run-events');
  const projectId = randomUUID();
  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    api = await import('../apps/api/src/run-events');
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'events',${'/test/' + projectId})`;
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });
  const run = async (input: object, sessionId: string | null, at: string) =>
    (
      await sql`INSERT INTO runs(project_id,provider,prompt,input,status,session_id,created_at)
        VALUES(${projectId},'claude','fixture',${sql.json(input)},'completed',${sessionId},${at})
        RETURNING id`
    )[0].id as string;

  it('pages a long run back to its first event, in order and without repeats', async () => {
    const id = await run({}, null, '2026-12-28T10:00:00Z');
    const other = await run({}, null, '2026-12-28T10:00:00Z');
    const total = api.RUN_EVENTS_PAGE * 2 + 5;
    await sql`INSERT INTO events(id,run_id,source_id,sequence,type,data)
      SELECT gen_random_uuid(), ${id}, ${'src-' + id}, n, 'message', jsonb_build_object('n', n)
      FROM generate_series(1, ${total}::int) n ORDER BY n`;
    await sql`INSERT INTO events(id,run_id,source_id,sequence,type,data)
      VALUES(gen_random_uuid(), ${other}, ${'src-' + other}, 1, 'message', '{}')`;
    const seen: number[] = [];
    let page = await api.runEvents(id);
    let pages = 1;
    seen.unshift(...page.events.map((e) => (e.data as { n: number }).n));
    while (page.hasOlder) {
      page = await api.runEvents(id, page.events[0].cursor);
      seen.unshift(...page.events.map((e) => (e.data as { n: number }).n));
      pages++;
    }
    expect(pages).toBe(3);
    expect(seen).toEqual(Array.from({ length: total }, (_, i) => i + 1));
  });

  it('lists the runs of a session, also one that has not started, and nothing for no session', async () => {
    const session = randomUUID();
    const first = await run({}, session, '2026-12-28T10:00:00Z');
    const second = await run({ sessionId: session }, null, '2026-12-28T11:00:00Z');
    const alone = await run({}, null, '2026-12-28T12:00:00Z');
    for (const id of [first, second])
      expect((await api.sessionRuns(id)).map((r) => r.id)).toEqual([first, second]);
    expect(await api.sessionRuns(alone)).toEqual([]);
    await expect(api.sessionRuns(randomUUID())).rejects.toThrow('Run not found');
  });

  it('keeps only the newest diff of a working run, and the final one (#225)', async () => {
    const { ingest } = await import('../apps/api/src/service');
    const id = await run({}, null, '2026-12-28T10:00:00Z');
    await sql`UPDATE runs SET status='running' WHERE id=${id}`;
    const diff = (n: number, text: string, live = true) => ({
      id: randomUUID(),
      runId: id,
      sourceId: 'diff-' + id,
      sequence: n,
      type: 'artifact',
      data: { kind: 'diff', text, ...(live ? { live } : {}) },
      at: new Date(Date.UTC(2026, 11, 28, 10, 0, n)).toISOString(),
    });
    const texts = async () => (await api.runEvents(id)).events.map((e: any) => e.data.text);
    const [first, second, final] = [diff(1, 'a'), diff(2, 'b'), diff(3, 'c', false)];
    await ingest(first);
    await ingest(second);
    expect(await texts()).toEqual(['b']);
    // The runner sends a batch again when its request failed half way.
    await ingest(first);
    await ingest(second);
    expect(await texts()).toEqual(['b']);
    await ingest(final);
    await ingest(second);
    expect(await texts()).toEqual(['c']);
  });
});
