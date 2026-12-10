import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  costUsd,
  defaultPermissions,
  usageEntries,
  usageQuerySchema,
} from '../packages/shared/src/index';
import seed from '../apps/api/price-book.json';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
const price = (model: string) => {
  const p = seed.find((x) => x.model === model)!;
  return { ...p, modelId: p.model };
};
const sonnet = (inputTokens: number, outputTokens = 10, costUSD = 0.01) => ({
  'claude-sonnet-5-5': {
    inputTokens,
    outputTokens,
    cacheReadInputTokens: 100,
    cacheCreationInputTokens: 50,
    costUSD,
  },
});
const codexTotal = (
  threadId: string,
  input: number,
  cached: number,
  output: number,
  model?: string,
) => ({
  total: {
    inputTokens: input,
    cachedInputTokens: cached,
    outputTokens: output,
    reasoningOutputTokens: 0,
  },
  threadId,
  ...(model ? { model } : {}),
});

describe.skipIf(!enabled)('Usage recording on PostgreSQL', () => {
  let sql: any, service: any, usage: any, migrations: any;
  let projectId: string;
  let sequence = 0;
  const newRun = async (
    o: {
      provider?: 'claude' | 'codex' | 'openrouter';
      kind?: string | null;
      createdAt?: string;
      sessionId?: string | null;
      status?: string;
      agentId?: string | null;
    } = {},
  ) => {
    const id = randomUUID();
    const input = {
      connection: o.kind ? { name: 'c', kind: o.kind, credentialRef: null, baseUrl: null } : null,
    };
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,input,session_id,agent_id,created_at)
      VALUES(${id},${projectId},${o.provider ?? 'claude'},'usage fixture',${o.status ?? 'running'},${sql.json(input)},
      ${o.sessionId === undefined ? 'session-' + id : o.sessionId},${o.agentId ?? null},${o.createdAt ?? new Date().toISOString()})`;
    return id;
  };
  const usageEvent = (runId: string, data: object, seq = ++sequence, sourceId = 'usage-test') => ({
    id: randomUUID(),
    runId,
    sourceId,
    sequence: seq,
    type: 'usage',
    data,
    at: new Date().toISOString(),
  });
  const record = (runId: string, data: object, seq?: number) =>
    service.ingest(usageEvent(runId, data, seq));
  const summary = (runId: string) => usage.runUsageSummary(runId);
  const report = (query: object) => usage.usageReport(usageQuerySchema.parse(query));

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    migrations = await import('../apps/api/src/migrate');
    await migrations.migrate();
    service = await import('../apps/api/src/service');
    usage = await import('../apps/api/src/usage');
    await usage.seedPriceBook();
    sequence = Number(
      (
        await sql`SELECT coalesce(max(sequence),0)::int m FROM events WHERE source_id='usage-test'`
      )[0].m,
    );
    // Runs from earlier passes of this file live in the future windows the report tests read.
    await sql`DELETE FROM run_usage WHERE run_id IN (SELECT id FROM runs WHERE created_at >= '2030-01-01')`;
    await sql`DELETE FROM runs WHERE created_at >= '2030-01-01'`;
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'usage',${'/test/' + projectId})`;
  });
  afterAll(async () => {
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('records one priced row per Claude model, including a subagent model (AC1)', async () => {
    const runId = await newRun({ kind: 'anthropic_key' });
    const modelUsage = {
      ...sonnet(1200, 800, 0.05),
      'claude-haiku-5-5': {
        inputTokens: 300,
        outputTokens: 40,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
        costUSD: 0.0001,
      },
    };
    await record(runId, { input_tokens: 1, costUsd: 0.0501, modelUsage });
    const result = await summary(runId);
    expect(result).toMatchObject({ status: 'reported', billing: 'api' });
    expect(result.rows).toHaveLength(2);
    for (const entry of usageEntries('claude', { modelUsage })) {
      const row = result.rows.find((r: any) => r.model === entry.model);
      expect(row).toMatchObject({
        source: 'session-' + runId,
        inputTokens: entry.inputTokens,
        providerCostUsd: entry.providerCostUsd,
      });
      expect(Math.abs(row.costUsd - costUsd(entry, price(entry.model)))).toBeLessThan(1e-6);
    }
    expect(result.providerCostUsd).toBe(0.0501);
  });

  it('prices 1-hour cache writes at the 1-hour rate, matching the provider (#76)', async () => {
    // Usage event of run cd832c14 (F0 gate), trimmed to the fields the parser reads.
    const runId = await newRun({ kind: 'anthropic_key' });
    await record(runId, {
      costUsd: 0.0448674,
      cache_creation: { ephemeral_1h_input_tokens: 9516, ephemeral_5m_input_tokens: 0 },
      modelUsage: {
        'claude-haiku-5-5': {
          costUSD: 0.0001264,
          inputTokens: 1184,
          outputTokens: 16,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0,
          cacheCreationEphemeral1hInputTokens: 0,
          canonicalModel: 'claude-haiku-5-5',
        },
        'claude-sonnet-5-5': {
          costUSD: 0.044741,
          inputTokens: 4,
          outputTokens: 91,
          cacheReadInputTokens: 57590,
          cacheCreationInputTokens: 9516,
          cacheCreationEphemeral1hInputTokens: 9516,
          canonicalModel: 'claude-sonnet-5-5',
        },
      },
    });
    const result = await summary(runId);
    expect(result.rows.find((r: any) => r.model === 'claude-sonnet-5-5')).toMatchObject({
      cacheWriteTokens: 9516,
      cacheWrite1hTokens: 9516,
      costUsd: 0.044741,
    });
    expect(result.costUsd).toBeCloseTo(0.0448674, 6);
  });

  it('backfills the 1-hour cache-write rate at 1.6x the 5-minute rate (migration 0013)', async () => {
    const model = 'tier-model-' + randomUUID().slice(0, 8);
    await migrations.rollback(12);
    await sql`INSERT INTO price_book(model_id,valid_from,input_usd_per_mtok,output_usd_per_mtok,cache_write_usd_per_mtok,cache_read_usd_per_mtok,source)
      VALUES(${model},'2030-01-01',2,10,2.5,0.1,'manual')`;
    await migrations.migrate();
    const [row] =
      await sql`SELECT cache_write_1h_usd_per_mtok::float8 r FROM price_book WHERE model_id=${model}`;
    expect(row.r).toBe(4);
  });

  it('keeps one row per Codex thread with the last cumulative totals (AC1, AC2)', async () => {
    const runId = await newRun({ provider: 'codex', kind: 'codex_local_login' });
    await record(runId, codexTotal('root', 100, 40, 10, 'gpt-6.2-sol'));
    await record(runId, codexTotal('child', 50, 0, 5));
    await record(runId, codexTotal('root', 200, 90, 20, 'gpt-6.2-sol'));
    await record(runId, codexTotal('root', 300, 140, 30, 'gpt-6.2-sol'));
    const result = await summary(runId);
    expect(result.billing).toBe('estimated');
    const root = result.rows.find((r: any) => r.source === 'root');
    const child = result.rows.find((r: any) => r.source === 'child');
    expect(root).toMatchObject({
      model: 'gpt-6.2-sol',
      inputTokens: 160,
      outputTokens: 30,
      cacheReadTokens: 140,
      cacheWriteTokens: null,
    });
    const [entry] = usageEntries('codex', codexTotal('root', 300, 140, 30, 'gpt-6.2-sol'));
    expect(root.costUsd).toBeCloseTo(costUsd(entry, price('gpt-6.2-sol')), 6);
    // Child thread models are not reported, so the tokens are kept unpriced (decision 5).
    expect(child).toMatchObject({
      model: '',
      inputTokens: 50,
      outputTokens: 5,
      costUsd: null,
      priceBookId: null,
    });
    expect(result.costUsd).toBe(root.costUsd);
    expect(result.rows.reduce((a: number, r: any) => a + r.inputTokens, 0)).toBe(210);
  });

  it('ignores replays and late older events (AC2)', async () => {
    const runId = await newRun({ provider: 'codex' });
    const batch = [
      usageEvent(runId, codexTotal('t', 10, 0, 1)),
      usageEvent(runId, codexTotal('t', 20, 0, 2)),
    ];
    for (const e of batch) await service.ingest(e);
    const before = await summary(runId);
    for (const e of batch) await service.ingest(e);
    expect((await summary(runId)).rows).toEqual(before.rows);
    // Same sequence as the first event but another source, so the event itself is new.
    const late = usageEvent(
      runId,
      codexTotal('t', 99, 0, 9),
      batch[0].sequence,
      'usage-late-' + runId,
    );
    await service.ingest(late);
    expect((await summary(runId)).rows[0]).toMatchObject({ inputTokens: 20, outputTokens: 2 });
  });

  it('freezes the cost at the price valid when the run was created (AC3)', async () => {
    const model = 'test-model-' + randomUUID().slice(0, 8);
    const rates = (x: number, validFrom: string) => ({
      model,
      validFrom,
      inputUsdPerMTok: x,
      outputUsdPerMTok: x,
      cacheWriteUsdPerMTok: x,
      cacheWrite1hUsdPerMTok: x,
      cacheReadUsdPerMTok: x,
      source: 'https://example.com/prices',
    });
    const data = {
      modelUsage: {
        [model]: {
          inputTokens: 1000000,
          outputTokens: 0,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0,
        },
      },
    };
    await usage.seedPriceBook([rates(1, '2030-01-01T00:00:00Z')]);
    const early = await newRun({ createdAt: '2030-06-01T00:00:00Z' });
    await record(early, data);
    await usage.seedPriceBook([rates(5, '2030-01-01T00:00:00Z'), rates(2, '2030-07-01T00:00:00Z')]);
    const late = await newRun({ createdAt: '2030-08-01T00:00:00Z' });
    await record(late, data);
    // A later event on the early run still uses the price from its creation time.
    await record(early, data);
    expect((await summary(early)).costUsd).toBe(1);
    expect((await summary(late)).costUsd).toBe(2);
    expect((await sql`SELECT count(*)::int c FROM price_book WHERE model_id=${model}`)[0].c).toBe(
      2,
    );
  });

  it('adds a future price that only prices runs created after it (#33)', async () => {
    const model = 'ui-model-' + randomUUID().slice(0, 8);
    const rates = (x: number, validFrom: string) => ({
      model,
      validFrom,
      inputUsdPerMTok: x,
      outputUsdPerMTok: x,
      cacheWriteUsdPerMTok: x,
      cacheWrite1hUsdPerMTok: x,
      cacheReadUsdPerMTok: x,
      source: '',
    });
    const data = {
      modelUsage: {
        [model]: {
          inputTokens: 1000000,
          outputTokens: 0,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0,
        },
      },
    };
    const now = Date.parse('2030-01-01T00:00:00Z');
    const first = await usage.addPrice(rates(1, '2030-01-01T00:00:00Z'), now);
    expect(first).toMatchObject({ modelId: model, inputUsdPerMTok: 1, source: 'manual' });
    const early = await newRun({ createdAt: '2030-03-01T00:00:00Z' });
    await record(early, data);
    await usage.addPrice(rates(3, '2030-04-01T00:00:00Z'), now);
    const late = await newRun({ createdAt: '2030-05-01T00:00:00Z' });
    await record(late, data);
    // Usage recorded after the add keeps the price valid when the early run was created.
    await record(early, data);
    expect((await summary(early)).costUsd).toBe(1);
    expect((await summary(late)).costUsd).toBe(3);
    const rows = (await usage.listPrices()).filter((r: any) => r.modelId === model);
    expect(rows.map((r: any) => r.inputUsdPerMTok)).toEqual([3, 1]);

    await expect(usage.addPrice(rates(9, '2029-12-31T23:58:00Z'), now)).rejects.toThrow(
      'A new price must start now or later',
    );
    // Inside the 60 s clock slack.
    await usage.addPrice(rates(2, '2029-12-31T23:59:30Z'), now);
    const duplicate = await usage
      .addPrice(rates(9, '2030-04-01T00:00:00Z'), now)
      .catch((e: any) => e);
    expect(duplicate.cause?.code ?? duplicate.code).toBe('23505');

    // The seed on restart neither overwrites nor duplicates a UI-added row.
    await usage.seedPriceBook([{ ...rates(7, '2030-04-01T00:00:00Z'), source: 'https://x.test' }]);
    const [kept] =
      await sql`SELECT count(*)::int c, max(input_usd_per_mtok)::float8 p FROM price_book WHERE model_id=${model} AND valid_from='2030-04-01T00:00:00Z'`;
    expect(kept).toEqual({ c: 1, p: 3 });
  });

  it('reports unknown, not zero, for runs without reported usage (AC4)', async () => {
    const createdAt = '2031-01-10T12:00:00Z';
    const silent = await newRun({ status: 'completed', createdAt });
    const errored = await newRun({ status: 'failed', createdAt });
    await record(errored, { costUsd: 0, modelUsage: undefined });
    await record(errored, {});
    for (const id of [silent, errored])
      expect(await summary(id)).toEqual({
        status: 'unknown',
        costUsd: null,
        providerCostUsd: null,
        billing: null,
        rows: [],
      });
    const r = await report({ from: '2031-01-10', to: '2031-01-11' });
    expect(r).toMatchObject({ groups: [], unknownRuns: 2 });
  });

  it.each([
    ['openrouter_key', 'api'],
    ['anthropic_key', 'api'],
    ['claude_local_login', 'estimated'],
    [null, 'estimated'],
  ])('bills a %s connection as %s', async (kind, billing) => {
    const runId = await newRun({ kind });
    await record(runId, { modelUsage: sonnet(1) });
    expect((await summary(runId)).billing).toBe(billing);
  });

  it('records only the difference for a continued session, unless the provider restarted', async () => {
    const sessionId = 'continued-' + randomUUID();
    const first = await newRun({ sessionId, createdAt: '2030-02-01T00:00:00Z' });
    await record(first, { modelUsage: sonnet(1000, 100, 0.03) });
    const second = await newRun({ sessionId, createdAt: '2030-02-02T00:00:00Z' });
    await record(second, { modelUsage: sonnet(1500, 160, 0.05) });
    const [row] = (await summary(second)).rows;
    expect(row).toMatchObject({
      inputTokens: 500,
      outputTokens: 60,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      providerCostUsd: 0.02,
    });
    expect(row.reported).toMatchObject({ inputTokens: 1500 });
    const third = await newRun({ sessionId, createdAt: '2030-02-03T00:00:00Z' });
    await record(third, { modelUsage: sonnet(200, 20, 0.01) });
    expect((await summary(third)).rows[0]).toMatchObject({ inputTokens: 200, outputTokens: 20 });
  });

  it('groups by agent, model, runtime and day in a time zone, flagging unpriced rows', async () => {
    const [agent] =
      await sql`INSERT INTO agents(name,runtime,permissions) VALUES('Usage agent','claude',${sql.json({ read: 'allow', write: 'allow', bash: 'ask', push: 'deny', merge: 'deny', external: 'ask' })}) RETURNING id`;
    const a = await newRun({
      agentId: agent.id,
      createdAt: '2031-03-01T22:30:00Z',
      status: 'completed',
    });
    await record(a, {
      modelUsage: { ...sonnet(100), 'mystery-model': { inputTokens: 7, outputTokens: 1 } },
    });
    const b = await newRun({ createdAt: '2031-03-02T10:00:00Z', status: 'completed' });
    await record(b, { modelUsage: sonnet(300) });
    const range = { from: '2031-03-01', to: '2031-03-03' };
    const byAgent = await report({ ...range, groupBy: 'agent' });
    expect(
      byAgent.groups.map((g: any) => [g.key, g.label, g.runs, g.inputTokens, g.unpricedRows]),
    ).toEqual([
      [agent.id, 'Usage agent', 1, 107, 1],
      [null, 'No agent', 1, 300, 0],
    ]);
    expect(byAgent.groups[0].costUsd).toBeGreaterThan(0);
    const byModel = await report({ ...range, groupBy: 'model' });
    expect(byModel.groups.map((g: any) => [g.key, g.runs, g.inputTokens, g.costUsd === 0])).toEqual(
      [
        ['claude-sonnet-5-5', 2, 400, false],
        ['mystery-model', 1, 7, true],
      ],
    );
    expect(byModel.groups[1]).toMatchObject({
      unpricedRows: 1,
      providerCostUsd: null,
      cacheWriteTokens: 0,
    });
    expect(byModel.groups[0].estimatedCostUsd).toBe(byModel.groups[0].costUsd);
    const c = await newRun({
      provider: 'codex',
      createdAt: '2031-03-02T11:00:00Z',
      status: 'completed',
    });
    await record(c, codexTotal('runtime-' + c, 50, 0, 5, 'gpt-5.5'));
    const byRuntime = await report({ ...range, groupBy: 'runtime' });
    expect(byRuntime.groups.map((g: any) => [g.key, g.label, g.runs, g.inputTokens])).toEqual([
      ['claude', 'claude', 2, 407],
      ['codex', 'codex', 1, 50],
    ]);
    const days = async (tz: string) =>
      (await report({ ...range, tz })).groups.map((g: any) => [g.key, g.runs]);
    expect(await days('UTC')).toEqual([
      ['2031-03-01', 1],
      ['2031-03-02', 2],
    ]);
    expect(await days('Europe/Istanbul')).toEqual([['2031-03-02', 3]]);
    expect(byModel.unknownRuns).toBe(0);
  });

  it('records an OpenRouter run with the charged cost and no price-book estimate', async () => {
    const runId = await newRun({
      provider: 'openrouter',
      kind: 'openrouter_key',
      sessionId: null,
      createdAt: '2032-05-01T10:00:00Z',
      status: 'completed',
    });
    const modelUsage = {
      'openai/gpt-test': {
        inputTokens: 90,
        outputTokens: 10,
        cacheReadInputTokens: 20,
        cacheCreationInputTokens: 0,
        costUSD: 0.03,
      },
    };
    await record(runId, { modelUsage });
    const result = await summary(runId);
    expect(result).toMatchObject({ status: 'reported', billing: 'api', providerCostUsd: 0.03 });
    expect(result.rows).toEqual([
      expect.objectContaining({ source: '', model: 'openai/gpt-test', costUsd: null }),
    ]);
    const byRuntime = await report({ from: '2032-05-01', to: '2032-05-02', groupBy: 'runtime' });
    expect(byRuntime.groups.map((g: any) => g.key)).toEqual(['openrouter']);
  });

  it('seeds the price book once and never updates an existing row', async () => {
    const count = async () => (await sql`SELECT count(*)::int c FROM price_book`)[0].c;
    const before = await count();
    await usage.seedPriceBook();
    expect(await count()).toBe(before);
    await usage.seedPriceBook(seed.map((x) => ({ ...x, inputUsdPerMTok: 999 })));
    expect(await count()).toBe(before);
    const [row] =
      await sql`SELECT input_usd_per_mtok::float8 p FROM price_book WHERE model_id='claude-sonnet-5-5' AND valid_from=${seed[2].validFrom}`;
    expect(row.p).toBe(2);
    await expect(usage.seedPriceBook([{ ...seed[0], inputUsdPerMTok: -1 }])).rejects.toThrow();
  });

  it('rolls migration 0003 back and forward', async () => {
    await migrations.rollback(2);
    expect((await sql`SELECT to_regclass('run_usage') t, to_regclass('price_book') p`)[0]).toEqual({
      t: null,
      p: null,
    });
    await migrations.migrate();
    await usage.seedPriceBook();
    expect((await sql`SELECT count(*)::int c FROM price_book`)[0].c).toBe(seed.length);
  });

  it('reports measured context, cache hit and config change per agent (#144c)', async () => {
    const [agent] =
      await sql`INSERT INTO agents(name,runtime,permissions) VALUES(${'Ctx ' + randomUUID().slice(0, 8)},'claude',${sql.json(defaultPermissions)}) RETURNING id`;
    const mk = async (day: number, hash: string, baseline: number | null, read: number) => {
      const id = await newRun({ agentId: agent.id, createdAt: `2030-02-0${day}T10:00:00Z` });
      await sql`UPDATE runs SET input = input || ${sql.json({ configHash: hash, ...(baseline === null ? {} : { baselineContextTokens: baseline }) })} WHERE id=${id}`;
      await record(id, {
        modelUsage: {
          'claude-sonnet-5-5': {
            inputTokens: 100 - read,
            outputTokens: 1,
            cacheReadInputTokens: read,
            cacheCreationInputTokens: 0,
            costUSD: 0.01,
          },
        },
      });
      return id;
    };
    await mk(1, 'a', 1000, 0);
    await mk(2, 'a', 3000, 50);
    await mk(3, 'b', 2000, 50);
    const r = await report({
      groupBy: 'agent',
      from: '2030-02-01T00:00:00Z',
      to: '2030-02-09T00:00:00Z',
    });
    const g = r.groups.find((x: any) => x.key === agent.id);
    expect(g.baselineContextTokensMedian).toBe(2000);
    expect(g.cacheHitRatio).toBeCloseTo(100 / 300);
    expect(g.configChangedAt).toBe('2030-02-03T10:00:00.000Z');
  });

  it('stores a session baseline on the run', async () => {
    const runId = await newRun();
    await service.ingest({
      id: randomUUID(),
      runId,
      sourceId: 'usage-test',
      sequence: ++sequence,
      type: 'session',
      data: { nativeId: 'n-' + runId, provider: 'claude', root: true, baselineContextTokens: 4242 },
      at: new Date().toISOString(),
    });
    const [row] = await sql`SELECT input FROM runs WHERE id=${runId}`;
    expect(row.input.baselineContextTokens).toBe(4242);
  });
});
