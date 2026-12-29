import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { usageSeriesQuerySchema, type UsageSeriesReport } from '../packages/shared/src/index';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

/** Seeded history around New Year 2036 and the clock change of 2035-10-28, seen from NOW. */
describe.skipIf(!enabled)('GET /usage/series on PostgreSQL (#201)', () => {
  let sql: any, usageSeries: any;
  let projectId: string, ada: string;
  const runs: string[] = [];
  // Wednesday 13:00 in Berlin.
  const NOW = new Date('2036-01-02T12:00:00Z');
  const series = (query: object, now = NOW): Promise<UsageSeriesReport> =>
    usageSeries(usageSeriesQuerySchema.parse(query), now);

  type Usage = { model?: string; cost?: number | null; charged?: number; billing?: string };
  const run = async (at: string, agentId: string | null, rows: Usage[], provider = 'claude') => {
    const id = randomUUID();
    runs.push(id);
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,input,agent_id,created_at)
      VALUES(${id},${projectId},${provider},'series fixture','completed','{}',${agentId},${at})`;
    for (const u of rows)
      await sql`INSERT INTO run_usage(run_id,source,model,input_tokens,output_tokens,cache_write_tokens,cache_read_tokens,reported,cost_usd,provider_cost_usd,billing,event_id,event_sequence)
        VALUES(${id},'s',${u.model ?? 'big'},10,5,${provider === 'codex' ? null : 20},100,'{}',${u.cost ?? null},${u.charged ?? null},${u.billing ?? 'api'},${randomUUID()},1)`;
  };

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    ({ usageSeries } = await import('../apps/api/src/usage-series'));
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'series',${'/test/' + projectId})`;
    const permissions = { read: 'allow', write: 'allow', bash: 'ask', push: 'deny', merge: 'deny' };
    [{ id: ada }] =
      await sql`INSERT INTO agents(name,runtime,permissions) VALUES(${'Ada ' + randomUUID().slice(0, 6)},'claude',${sql.json({ ...permissions, external: 'ask' })}) RETURNING id`;
    // Two models in one run.
    await run('2036-01-01T10:00:00Z', ada, [{ cost: 2 }, { model: 'small', cost: 0.5 }]);
    // 23:30 UTC on Dec 31 is already New Year's Day in Berlin.
    await run('2035-12-31T23:30:00Z', ada, [{ cost: 1, billing: 'estimated' }]);
    await run('2035-12-31T10:00:00Z', null, [{ charged: 0.25 }], 'openrouter');
    await run('2035-12-30T10:00:00Z', null, [{ model: 'free' }], 'codex');
    await run('2036-01-02T09:00:00Z', ada, []);
    // Both sides of the hour that happens twice, and the Monday after.
    await run('2035-10-27T22:30:00Z', ada, [{ cost: 3 }]);
    await run('2035-10-28T22:30:00Z', ada, [{ cost: 4 }]);
    await run('2035-10-28T23:30:00Z', ada, [{ cost: 5 }]);
  });
  afterAll(async () => {
    await sql`DELETE FROM run_usage WHERE run_id IN ${sql(runs)}`;
    await sql`DELETE FROM runs WHERE id IN ${sql(runs)}`;
    await sql`DELETE FROM agents WHERE id=${ada}`;
    await sql`DELETE FROM projects WHERE id=${projectId}`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  it('fills 30 days, 12 weeks and 12 months, empty ones included', async () => {
    const day = await series({ bucket: 'day' });
    expect(day.buckets).toHaveLength(30);
    expect([day.buckets[0], day.buckets.at(-1)]).toEqual(['2035-12-04', '2036-01-02']);
    expect(day.from).toBe('2035-12-03T23:00:00.000Z');
    expect(day.total.costSeries.slice(-4)).toEqual([0, 0.25, 3.5, 0]);
    expect(day.total.runSeries.slice(-4)).toEqual([1, 1, 2, 0]);
    const week = await series({ bucket: 'week' });
    expect(week.buckets).toHaveLength(12);
    expect(week.buckets.slice(-2)).toEqual(['2035-12-24', '2035-12-31']);
    expect(week.total.costSeries.slice(-2)).toEqual([0, 3.75]);
    const month = await series({ bucket: 'month' });
    expect(month.buckets).toHaveLength(12);
    expect(month.buckets.slice(-2)).toEqual(['2035-12-01', '2036-01-01']);
    expect(month.total.costSeries.slice(-4)).toEqual([12, 0, 0.25, 3.5]);
  });

  it('keeps days and weeks apart across the clock change', async () => {
    const day = await series({ bucket: 'day', count: 3 }, new Date('2035-10-29T12:00:00Z'));
    expect(day.buckets).toEqual(['2035-10-27', '2035-10-28', '2035-10-29']);
    expect(day.total.costSeries).toEqual([0, 7, 5]);
    const week = await series({ bucket: 'week', count: 2 }, new Date('2035-10-29T12:00:00Z'));
    expect(week.total.costSeries).toEqual([7, 5]);
  });

  it.each(['agent', 'model', 'runtime'])('adds up to the same totals by %s', async (by) => {
    for (const bucket of ['day', 'week', 'month']) {
      const r = await series({ by, bucket });
      const cost = bucket === 'day' ? 3.75 : 15.75;
      expect(r.total.costUsd).toBe(cost);
      expect(sum(r.total.costSeries)).toBe(cost);
      expect(sum(r.groups.map((g) => g.costUsd))).toBe(cost);
      expect(sum(r.groups.flatMap((g) => g.costSeries))).toBe(cost);
      expect(sum(r.groups.map((g) => g.tokens))).toBe(r.total.tokens);
      expect(sum(r.groups.flatMap((g) => g.tokenSeries))).toBe(r.total.tokens);
      expect(sum(r.total.tokenSeries)).toBe(r.total.tokens);
    }
  });

  it('counts a run with two models once, and names missing cost and usage', async () => {
    const r = await series({ by: 'model' });
    expect(r.groups.map((g) => [g.label, g.runs, g.costUsd, g.unpricedRows])).toEqual([
      ['big', 3, 3.25, 0],
      ['small', 1, 0.5, 0],
      ['free', 1, 0, 1],
    ]);
    // Four runs reported usage, the fifth did not; the charged cost counts where no price exists.
    expect(r.total).toMatchObject({ runs: 4, estimatedCostUsd: 1, unpricedRows: 1 });
    expect(r.total).toMatchObject({ inputTokens: 50, outputTokens: 25, cacheReadTokens: 500 });
    expect(r.total).toMatchObject({ cacheWriteTokens: 80, tokens: 655 });
    expect(r.unknownRuns).toBe(1);
    const agents = (await series({ by: 'agent' })).groups;
    expect(agents.map((g) => [g.key, g.runs])).toEqual([
      [ada, 2],
      [null, 2],
    ]);
  });

  it('compares with the same stretch before, up to the same point', async () => {
    // One bucket: Jan 2 until 13:00, against Jan 1 until 13:00 (runs at 00:30 and 11:00).
    expect((await series({ count: 1 })).previous).toMatchObject({ runs: 2, costUsd: 3.5 });
    const early = await series({ count: 1 }, new Date('2036-01-02T08:00:00Z'));
    expect(early.previous).toMatchObject({ runs: 1, costUsd: 1 });
  });

  it('gives the running day, week and month their own totals', async () => {
    // Tuesday 00:30 in Berlin: nothing today, Monday in the week, the clock change in the month.
    const now = new Date('2035-10-29T23:30:00Z');
    const cost = async (bucket: string) => (await series({ bucket, count: 1 }, now)).total.costUsd;
    expect([await cost('day'), await cost('week'), await cost('month')]).toEqual([0, 5, 12]);
  });

  it('gives zeros for a period without runs', async () => {
    const r = await series({ bucket: 'week' }, new Date('2039-06-01T00:00:00Z'));
    expect(r.groups).toEqual([]);
    expect(r.total).toMatchObject({ runs: 0, costUsd: 0, tokens: 0 });
    expect(r.previous.costUsd).toBe(0);
    expect(r.total.costSeries).toEqual(Array(12).fill(0));
  });
});
