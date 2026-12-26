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

describe.skipIf(!enabled)('Budgets on PostgreSQL', () => {
  let sql: any, service: any, budgets: any, migrations: any, server: Server, base: string;
  let projectId: string, sourceId: string, model: string;
  const NOW = new Date('2032-03-10T12:00:00Z');
  const permissions = {
    read: 'allow',
    write: 'allow',
    bash: 'ask',
    push: 'deny',
    merge: 'deny',
    external: 'ask',
  };

  // A cap of 8 parallel runs per agent keeps these budget tests clear of the agent_busy wait (#46).
  const agent = async (runCap: number | null = 1.5, runtime = 'claude') =>
    (
      await sql`INSERT INTO agents(name,runtime,permissions,run_cap_usd,max_concurrent_runs) VALUES(${'B ' + randomUUID().slice(0, 8)},${runtime},${sql.json(permissions)},${runCap},8) RETURNING id`
    )[0].id as string;
  const budget = async (
    scopeId: string | null,
    limit: number,
    o: { period?: string; scope?: string; warn?: number } = {},
  ) =>
    (
      await sql`INSERT INTO budgets(scope,scope_id,period,limit_usd,warn_pct) VALUES(${o.scope ?? (scopeId ? 'agent' : 'workspace')},${scopeId},${o.period ?? 'month'},${limit},${o.warn ?? 80}) RETURNING id`
    )[0].id as string;
  const task = async () =>
    (
      await sql`INSERT INTO tasks(title,source_id,external_id) VALUES('Budget task',${sourceId},${randomUUID()}) RETURNING id`
    )[0].id as string;
  // Before 2030: usage-integration deletes runs it finds in its 2030+ report windows.
  let created = Date.parse('2029-01-01T00:00:00Z');
  const run = async (
    agentId: string | null,
    o: { provider?: string; taskId?: string; status?: string } = {},
  ) => {
    const id = randomUUID();
    // Increasing created_at keeps the queue order deterministic.
    created += 1000;
    await sql`INSERT INTO runs(id,project_id,task_id,provider,prompt,status,input,agent_id,created_at)
      VALUES(${id},${projectId},${o.taskId ?? null},${o.provider ?? 'claude'},'budget fixture',${o.status ?? 'queued'},${sql.json({ projectId })},${agentId},${new Date(created).toISOString()})`;
    return id;
  };
  /** A finished run that already cost `amount` in the period of `at`. */
  const spent = async (budgetId: string, amount: number, at = NOW) => {
    const runId = await run(null, { status: 'completed' });
    await sql`INSERT INTO budget_reservations(budget_id,run_id,period_start,cap_usd,amount_usd,state)
      SELECT ${budgetId}, ${runId}, date_trunc(b.period, ${at.toISOString()}::timestamptz AT TIME ZONE 'Europe/Berlin') AT TIME ZONE 'Europe/Berlin', ${amount}, ${amount}, 'settled'
      FROM budgets b WHERE b.id = ${budgetId}`;
  };
  const runRow = async (id: string) =>
    (await sql`SELECT status, reason FROM runs WHERE id=${id}`)[0];
  const reservations = async (runId: string) =>
    sql`SELECT budget_id, state, override, cap_usd::float8 cap, amount_usd::float8 amount, period_start FROM budget_reservations WHERE run_id=${runId}`;
  const approvals = async (runId: string) =>
    sql`SELECT id, decision, request FROM approvals WHERE run_id=${runId} ORDER BY created_at`;
  const events = async (runId: string, type: string) =>
    sql`SELECT source_id, data FROM events WHERE run_id=${runId} AND type=${type}`;
  const finish = (...ids: string[]) =>
    sql`UPDATE runs SET status='completed' WHERE id IN ${sql(ids)}`;
  // Usage counters are cumulative; a higher sequence lets the newer report win.
  let sequence = 0;
  const ingest = (runId: string, type: string, data: object) =>
    service.ingest({
      id: randomUUID(),
      runId,
      sourceId: randomUUID(),
      sequence: ++sequence,
      type,
      data,
      at: new Date().toISOString(),
    });
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: await res.json() };
  };

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    migrations = await import('../apps/api/src/migrate');
    await migrations.migrate();
    service = await import('../apps/api/src/service');
    budgets = await import('../apps/api/src/budget-queries');
    const usage = await import('../apps/api/src/usage');
    model = 'budget-model-' + randomUUID().slice(0, 8);
    // $1 per million tokens of every kind, so token counts read as dollars.
    await usage.seedPriceBook([
      {
        model,
        validFrom: '2020-01-01T00:00:00Z',
        inputUsdPerMTok: 1,
        outputUsdPerMTok: 1,
        cacheWriteUsdPerMTok: 1,
        cacheWrite1hUsdPerMTok: 1,
        cacheReadUsdPerMTok: 1,
        source: 'https://example.com/prices',
      },
    ]);
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'budgets',${'/test/' + projectId})`;
    sourceId = (
      await sql`INSERT INTO task_sources(name,kind,next_sync_at) VALUES(${'Budget src ' + randomUUID()},'fake','infinity') RETURNING id`
    )[0].id;
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    app.use('/api/v1', (await import('../apps/api/src/budget-routes')).budgetRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  beforeEach(async () => {
    // Two global slots: leave none taken by runs from other tests.
    await sql`UPDATE runs SET status='completed' WHERE status IN ('queued','dispatching','running','waiting_approval')`;
    await sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ lastSeen: new Date().toISOString() })}) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`;
  });
  afterAll(async () => {
    server?.close();
    await sql`DELETE FROM budgets WHERE scope='workspace'`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('moves agent monthly budgets into budgets and back (migration 0012)', async () => {
    await migrations.rollback(11);
    const [row] =
      await sql`INSERT INTO agents(name,runtime,permissions,budget_monthly_usd,budget_warn_pct) VALUES(${'M ' + randomUUID().slice(0, 8)},'claude',${sql.json(permissions)},12.5,70) RETURNING id`;
    await migrations.migrate();
    expect(
      await sql`SELECT scope, period, limit_usd::float8 l, warn_pct FROM budgets WHERE scope_id=${row.id}`,
    ).toEqual([{ scope: 'agent', period: 'month', l: 12.5, warn_pct: 70 }]);
    expect(
      (
        await sql`SELECT count(*)::int c FROM information_schema.columns WHERE table_name='agents' AND column_name LIKE 'budget_%'`
      )[0].c,
    ).toBe(0);
    await migrations.rollback(11);
    expect(
      (
        await sql`SELECT budget_monthly_usd::float8 b, budget_warn_pct w FROM agents WHERE id=${row.id}`
      )[0],
    ).toEqual({ b: 12.5, w: 70 });
    expect((await sql`SELECT to_regclass('budgets') t`)[0].t).toBeNull();
    await migrations.migrate();
  });

  it('reserves for exactly one of two parallel dispatches when only one cap fits', async () => {
    const a = await agent(1.5);
    const b = await budget(a, 10);
    await spent(b, 8);
    const [first, second] = [await run(a), await run(a)];
    await Promise.all([service.dispatch(NOW), service.dispatch(NOW)]);
    expect(await runRow(first)).toEqual({ status: 'dispatching', reason: null });
    expect(await runRow(second)).toEqual({ status: 'queued', reason: 'budget' });
    expect(await reservations(first)).toMatchObject([
      { budget_id: b, state: 'held', cap: 1.5, amount: 1.5, override: false },
    ]);
    expect(await reservations(second)).toEqual([]);
    const [launch] =
      await sql`SELECT payload FROM commands WHERE run_id=${first} AND type='launch'`;
    expect(launch.payload).toMatchObject({ id: first, budgetCapUsd: 1.5 });
  });

  it('blocks once: task blocked, one approval and one event however many ticks pass', async () => {
    const a = await agent(2);
    const b = await budget(a, 1);
    const taskId = await task();
    const id = await run(a, { taskId });
    for (let i = 0; i < 3; i++) await service.dispatch(NOW);
    expect(await runRow(id)).toEqual({ status: 'queued', reason: 'budget' });
    expect((await sql`SELECT status FROM tasks WHERE id=${taskId}`)[0].status).toBe('blocked');
    expect(
      await sql`SELECT payload FROM task_outbox WHERE task_id=${taskId} AND op='status'`,
    ).toEqual([{ payload: { status: 'blocked' } }]);
    const [approval, ...more] = await approvals(id);
    expect(more).toEqual([]);
    expect(approval).toMatchObject({ decision: null });
    expect(approval.request).toMatchObject({
      kind: 'budget',
      budgetId: b,
      limitUsd: 1,
      committedUsd: 0,
      capUsd: 2,
    });
    expect(approval.request.title).toMatch(/^Budget limit reached: B /);
    expect(await events(id, 'budget_stopped')).toHaveLength(1);
  });

  it('lets a later run take a free slot past a blocked one', async () => {
    const blocked = await agent(2);
    await budget(blocked, 1);
    const free = await agent(2);
    const [stuck, next] = [await run(blocked), await run(free)];
    await service.dispatch(NOW);
    expect((await runRow(stuck)).status).toBe('queued');
    expect((await runRow(next)).status).toBe('dispatching');
  });

  it('marks queued runs runner_offline or slots_full and leaves budget alone (#79)', async () => {
    const blocked = await agent(2);
    await budget(blocked, 1);
    const stuck = await run(blocked);
    await service.dispatch(NOW);
    expect(await runRow(stuck)).toEqual({ status: 'queued', reason: 'budget' });
    await sql`DELETE FROM settings WHERE key='runner'`;
    const waiting = await run(await agent(2));
    await service.dispatch(NOW);
    expect(await runRow(waiting)).toEqual({ status: 'queued', reason: 'runner_offline' });
    expect(await runRow(stuck)).toEqual({ status: 'queued', reason: 'budget' });
    await sql`INSERT INTO settings(key,value) VALUES('runner',${sql.json({ lastSeen: new Date().toISOString() })})`;
    const [first, second] = [
      await run(null, { status: 'running' }),
      await run(null, { status: 'running' }),
    ];
    await service.dispatch(NOW);
    expect(await runRow(waiting)).toEqual({ status: 'queued', reason: 'slots_full' });
    expect(await runRow(stuck)).toEqual({ status: 'queued', reason: 'budget' });
    await sql`UPDATE runs SET status='completed' WHERE id IN (${first},${second})`;
    await service.dispatch(NOW);
    expect(await runRow(waiting)).toEqual({ status: 'dispatching', reason: null });
    expect(await runRow(stuck)).toEqual({ status: 'queued', reason: 'budget' });
  });

  it('allows one run past the limit, keeps a denied one waiting, and starts both after rollover', async () => {
    const a = await agent(2);
    const b = await budget(a, 4);
    const [allowed, denied, waiting] = [await run(a), await run(a), await run(a)];
    // 2.5 of 4 dollars spent, so no cap of 2 fits this period; two fit the next one.
    await spent(b, 2.5);
    await service.dispatch(NOW);
    const approvalOf = async (id: string) => (await approvals(id))[0].id;
    await service.resolveApproval(await approvalOf(allowed), 'allow');
    await service.resolveApproval(await approvalOf(allowed), 'allow');
    expect(
      await sql`SELECT data FROM events WHERE type='approval_resolved' AND run_id=${allowed}`,
    ).toMatchObject([{ data: { kind: 'budget', decision: 'allow' } }]);
    await service.resolveApproval(await approvalOf(denied), 'deny');
    await expect(service.resolveApproval(await approvalOf(denied), 'allow')).rejects.toThrow(
      'already resolved',
    );
    await service.dispatch(NOW);
    expect(await runRow(allowed)).toEqual({ status: 'dispatching', reason: null });
    expect(await reservations(allowed)).toMatchObject([{ override: true, amount: 2 }]);
    expect(await runRow(denied)).toEqual({ status: 'queued', reason: 'budget' });
    expect(await runRow(waiting)).toEqual({ status: 'queued', reason: 'budget' });
    // No command goes to the runner for a budget approval.
    expect(await sql`SELECT type FROM commands WHERE run_id=${allowed}`).toEqual([
      { type: 'launch' },
    ]);
    await finish(allowed);

    const april = new Date('2032-04-01T00:00:00Z');
    await service.dispatch(april);
    expect((await runRow(denied)).status).toBe('dispatching');
    expect((await runRow(waiting)).status).toBe('dispatching');
    expect((await approvals(waiting))[0].decision).toBe('expired');
    expect((await approvals(denied))[0].decision).toBe('deny');
    await expect(service.resolveApproval(await approvalOf(waiting), 'allow')).rejects.toThrow();
  });

  it('writes one budget_warning per budget and period', async () => {
    const a = await agent(1.5);
    const b = await budget(a, 10, { warn: 80 });
    await spent(b, 5);
    const runs = [await run(a), await run(a)];
    await service.dispatch(NOW);
    const warnings =
      await sql`SELECT source_id, data FROM events WHERE type='budget_warning' AND data->>'budgetId'=${b}`;
    expect(warnings).toHaveLength(1);
    expect(warnings[0].source_id).toMatch(
      new RegExp(`^budget:${b}:2032-02-29T23:00:00.000Z:warning$`),
    );
    expect(warnings[0].data).toMatchObject({ limitUsd: 10, capUsd: 1.5, committedUsd: 8 });
    await finish(...runs);
  });

  it('holds max(cap, cost) while running and settles to the recorded cost (Claude)', async () => {
    const a = await agent(1.5);
    const b = await budget(a, 100);
    const id = await run(a);
    await service.dispatch(NOW);
    await ingest(id, 'status', { status: 'running' });
    const claude = (tokens: number) => ({
      modelUsage: {
        [model]: {
          inputTokens: tokens,
          outputTokens: 0,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0,
          costUSD: 9,
        },
      },
    });
    await ingest(id, 'usage', claude(500000));
    expect(await reservations(id)).toMatchObject([{ budget_id: b, state: 'held', amount: 1.5 }]);
    await ingest(id, 'usage', claude(1700000));
    expect(await reservations(id)).toMatchObject([{ state: 'held', amount: 1.7 }]);
    await ingest(id, 'status', { status: 'completed' });
    expect(await reservations(id)).toMatchObject([{ state: 'settled', amount: 1.7 }]);
    const listed = (await budgets.listBudgets(NOW)).find((x: any) => x.id === b);
    expect(listed).toMatchObject({ spentUsd: 1.7, heldUsd: 0, unknownRuns: 0, state: 'ok' });
  });

  it('reports what runs cost before the budget was added, without counting it (#201)', async () => {
    const a = await agent();
    const usage = (id: string, cost: number | null, charged: number | null) =>
      sql`INSERT INTO run_usage(run_id,source,model,input_tokens,output_tokens,reported,cost_usd,provider_cost_usd,billing,event_id,event_sequence)
        VALUES(${id},'s','m',1,1,'{}',${cost},${charged},'api',${randomUUID()},1)`;
    const at = (id: string, when: string) => sql`UPDATE runs SET created_at=${when} WHERE id=${id}`;
    const before = await run(a, { status: 'completed' });
    const charged = await run(a, { status: 'completed' });
    const lastMonth = await run(a, { status: 'completed' });
    const after = await run(a, { status: 'completed' });
    const other = await run(await agent(), { status: 'completed' });
    await usage(before, 1.25, 9);
    await usage(charged, null, 0.5);
    for (const id of [lastMonth, after, other]) await usage(id, 4, null);
    for (const id of [before, charged, other]) await at(id, '2032-03-02T10:00:00Z');
    await at(lastMonth, '2032-02-20T10:00:00Z');
    await at(after, '2032-03-06T10:00:00Z');
    const b = await budget(a, 10);
    const listed = async () => (await budgets.listBudgets(NOW)).find((x: any) => x.id === b);
    await sql`UPDATE budgets SET created_at='2032-03-05T10:00:00Z' WHERE id=${b}`;
    expect(await listed()).toMatchObject({ spentUsd: 0, uncountedUsd: 1.75, state: 'ok' });
    // A budget from an earlier period counted every run of this one.
    await sql`UPDATE budgets SET created_at='2032-01-05T10:00:00Z' WHERE id=${b}`;
    expect((await listed()).uncountedUsd).toBe(0);
    await sql`DELETE FROM run_usage WHERE run_id IN ${sql([before, charged, lastMonth, after, other])}`;
  });

  it('keeps the cap of a finished run without usage as unknown, never 0', async () => {
    const a = await agent(1.5);
    const b = await budget(a, 100);
    const id = await run(a);
    await service.dispatch(NOW);
    await ingest(id, 'status', { status: 'cancelled' });
    expect(await reservations(id)).toMatchObject([{ state: 'unknown', amount: 1.5 }]);
    expect((await budgets.listBudgets(NOW)).find((x: any) => x.id === b)).toMatchObject({
      spentUsd: 0,
      heldUsd: 1.5,
      unknownRuns: 1,
    });
  });

  it('cancels a Codex run whose recorded cost reaches its cap and blocks its task', async () => {
    const a = await agent(1.5, 'codex');
    await budget(a, 100);
    const taskId = await task();
    const id = await run(a, { provider: 'codex', taskId });
    await service.dispatch(NOW);
    await ingest(id, 'status', { status: 'running' });
    const total = (input: number) => ({
      total: {
        inputTokens: input,
        cachedInputTokens: 0,
        outputTokens: 0,
        reasoningOutputTokens: 0,
      },
      threadId: 'root',
      model,
    });
    await ingest(id, 'usage', total(1000000));
    expect(await runRow(id)).toEqual({ status: 'running', reason: null });
    await ingest(id, 'usage', total(1600000));
    await ingest(id, 'usage', total(1800000));
    expect(await runRow(id)).toEqual({ status: 'running', reason: 'budget' });
    expect(await sql`SELECT payload FROM commands WHERE run_id=${id} AND type='cancel'`).toEqual([
      { payload: { runId: id, reason: 'budget' } },
    ]);
    expect(await events(id, 'budget_stopped')).toMatchObject([
      { data: { capUsd: 1.5, actualUsd: 1.6 } },
    ]);
    expect(await reservations(id)).toMatchObject([{ state: 'held', amount: 1.8 }]);
    await ingest(id, 'status', { status: 'cancelled' });
    expect(await runRow(id)).toEqual({ status: 'cancelled', reason: 'budget' });
    expect((await sql`SELECT status FROM tasks WHERE id=${taskId}`)[0].status).toBe('blocked');
    expect(await reservations(id)).toMatchObject([{ state: 'settled', amount: 1.8 }]);
    await service.dispatch(NOW);
    expect((await runRow(id)).status).toBe('cancelled');
  });

  it('stores a budget stop reported by the runner', async () => {
    const id = await run(await agent(1.5));
    await service.dispatch(NOW);
    await ingest(id, 'status', { status: 'failed', reason: 'budget', error: 'Budget cap reached' });
    expect(await runRow(id)).toEqual({ status: 'failed', reason: 'budget' });
  });

  it('counts periods in Europe/Berlin: month, ISO week and day boundaries', async () => {
    const a = await agent(0.5);
    const month = await budget(a, 100);
    const week = await budget(a, 100, { period: 'week' });
    const day = await budget(a, 100, { period: 'day' });
    const startOf = async (id: string, at: string) => {
      const runId = await run(a);
      await service.dispatch(new Date(at));
      await finish(runId);
      const [r] =
        await sql`SELECT period_start FROM budget_reservations WHERE run_id=${runId} AND budget_id=${id}`;
      return r.period_start.toISOString();
    };
    // 2026-11-30T22:59Z is 23:59 on Monday 30 November in Berlin (CET, UTC+1).
    expect(await startOf(month, '2026-11-30T22:59:00Z')).toBe('2026-10-31T23:00:00.000Z');
    expect(await startOf(month, '2026-11-30T23:00:00Z')).toBe('2026-11-30T23:00:00.000Z');
    expect(await startOf(week, '2026-11-29T22:59:00Z')).toBe('2026-11-22T23:00:00.000Z');
    expect(await startOf(week, '2026-11-29T23:00:00Z')).toBe('2026-11-29T23:00:00.000Z');
    expect(await startOf(day, '2026-11-30T22:59:00Z')).toBe('2026-11-29T23:00:00.000Z');
    // Summer time (CEST, UTC+2): April starts at 22:00Z.
    expect(await startOf(month, '2027-03-31T22:00:00Z')).toBe('2027-03-31T22:00:00.000Z');
    const listed = (await budgets.listBudgets(new Date('2026-11-30T23:00:00Z'))).find(
      (x: any) => x.id === month,
    );
    expect(listed).toMatchObject({
      periodStart: '2026-11-30T23:00:00.000Z',
      periodEnd: '2026-12-31T23:00:00.000Z',
    });
  });

  it('serves the budget routes with validation, conflicts and a guarded delete', async () => {
    const a = await agent(1.5);
    expect(
      (await send('POST', '/budgets', { scope: 'agent', period: 'week', limitUsd: 5 })).status,
    ).toBe(400);
    expect(
      (
        await send('POST', '/budgets', {
          scope: 'agent',
          scopeId: randomUUID(),
          period: 'week',
          limitUsd: 5,
        })
      ).status,
    ).toBe(404);
    const created = await send('POST', '/budgets', {
      scope: 'agent',
      scopeId: a,
      period: 'week',
      limitUsd: 5,
    });
    expect(created).toMatchObject({
      status: 201,
      json: { scope: 'agent', scopeId: a, limitUsd: 5, warnPct: 80 },
    });
    expect(
      (await send('POST', '/budgets', { scope: 'agent', scopeId: a, period: 'week', limitUsd: 9 }))
        .status,
    ).toBe(409);
    const workspace = await send('POST', '/budgets', {
      scope: 'workspace',
      period: 'day',
      limitUsd: 1000,
    });
    expect(workspace.status).toBe(201);
    expect(
      (await send('POST', '/budgets', { scope: 'workspace', period: 'day', limitUsd: 1 })).status,
    ).toBe(409);
    expect((await send('PATCH', `/budgets/${created.json.id}`, { limitUsd: -1 })).status).toBe(400);
    expect(
      (await send('PATCH', `/budgets/${created.json.id}`, { warnPct: 50 })).json,
    ).toMatchObject({ limitUsd: 5, warnPct: 50 });
    expect((await send('PATCH', `/budgets/${randomUUID()}`, { warnPct: 50 })).status).toBe(404);
    const listed = (await send('GET', '/budgets')).json;
    expect(listed.find((x: any) => x.id === created.json.id)).toMatchObject({
      label: expect.stringMatching(/^B /),
      state: 'ok',
      heldUsd: 0,
    });
    expect(listed.find((x: any) => x.id === workspace.json.id)).toMatchObject({
      label: 'Workspace',
    });

    const id = await run(a);
    await service.dispatch(NOW);
    expect((await send('DELETE', `/budgets/${created.json.id}`)).status).toBe(409);
    await ingest(id, 'status', { status: 'cancelled' });
    expect((await send('DELETE', `/budgets/${created.json.id}`)).status).toBe(200);
    expect((await send('DELETE', `/budgets/${workspace.json.id}`)).status).toBe(200);
    expect((await send('DELETE', `/budgets/${workspace.json.id}`)).status).toBe(404);

    expect((await send('GET', '/budgets/policy')).json).toEqual({ defaultRunCapUsd: 5 });
    expect((await send('PUT', '/budgets/policy', { defaultRunCapUsd: 0 })).status).toBe(400);
    expect((await send('PUT', '/budgets/policy', { defaultRunCapUsd: 2.5 })).json).toEqual({
      defaultRunCapUsd: 2.5,
    });
    const uncapped = await run(await agent(null));
    await service.dispatch(NOW);
    const [launch] =
      await sql`SELECT payload FROM commands WHERE run_id=${uncapped} AND type='launch'`;
    expect(launch.payload.budgetCapUsd).toBe(2.5);
    await sql`DELETE FROM settings WHERE key='budget'`;
  });
});
