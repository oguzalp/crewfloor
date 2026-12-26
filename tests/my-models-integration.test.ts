import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { defaultPermissions, usageSeriesQuerySchema } from '../packages/shared/src/index';
// Opt-in like the other integration tests: needs a dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

describe.skipIf(!enabled)('My models and their prices on PostgreSQL (#204)', () => {
  let sql: any, server: Server, base: string, service: any, usage: any;
  let heartbeat: any[] = [];
  let projectId: string;
  let sequence = 0;
  // Unique ids, so other files' prices and models never matter.
  const tag = randomUUID().slice(0, 8);
  const id = (name: string) => `test-${name}-${tag}`;
  const agents: string[] = [];

  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: await res.json() };
  };
  const online = (lastSeen = new Date().toISOString()) =>
    sql`INSERT INTO settings (key, value) VALUES ('runner', ${sql.json({ lastSeen })})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  const listed = (name: string, input: number, output = input * 5) => ({
    id: `anthropic/${id(name)}`,
    inputPrice: input,
    outputPrice: output,
  });
  /** Sync now, answered by a runner with this list or error. */
  const sync = async (models: object[], error: string | null = null) => {
    expect((await send('POST', '/models/sync', {})).status).toBe(202);
    const [command] = await sql`SELECT id, payload FROM commands
      WHERE type='models.list' AND status='pending' AND payload->>'key'='prices:models_dev'`;
    expect(command.payload).toEqual({
      key: 'prices:models_dev',
      source: 'models_dev',
      connection: null,
    });
    const res = await send('POST', '/runner/model-catalog', {
      commandId: command.id,
      models,
      error,
    });
    expect(res.json).toEqual({ ok: true, applied: true });
  };
  const add = (name: string) =>
    send('POST', '/models', { provider: 'anthropic', modelId: id(name) });
  const mine = async (name: string) =>
    (await send('GET', '/models')).json.models.find((m: any) => m.modelId === id(name));
  const prices = (name: string) =>
    sql`SELECT input_usd_per_mtok::float8 AS input, origin FROM price_book
      WHERE model_id=${id(name)} ORDER BY valid_from`;
  const agent = async (model: string, sub?: string) => {
    const agentId = randomUUID();
    agents.push(agentId);
    await sql`INSERT INTO agents(id,name,runtime,model,permissions) VALUES(${agentId},${'A ' + model},'claude',${model},${sql.json(defaultPermissions)})`;
    if (sub)
      await sql`INSERT INTO agent_subagents(agent_id,slug,description,instructions,model)
        VALUES(${agentId},'helper','d','p',${sub})`;
    return agentId;
  };
  const run = async (model: string, provider = 'claude', kind: string | null = 'anthropic_key') => {
    const runId = randomUUID();
    const input = { connection: kind && { name: 'c', kind, credentialRef: null, baseUrl: null } };
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,input,session_id)
      VALUES(${runId},${projectId},${provider},'my models',${'completed'},${sql.json(input)},${'s-' + runId})`;
    await service.ingest({
      id: randomUUID(),
      runId,
      sourceId: 'my-models-' + tag,
      sequence: ++sequence,
      type: 'usage',
      data: {
        modelUsage: {
          [model]: {
            inputTokens: 1_000_000,
            outputTokens: 0,
            cacheReadInputTokens: 0,
            cacheCreationInputTokens: 0,
            costUSD: 7,
          },
        },
      },
      at: new Date().toISOString(),
    });
    return (await usage.runUsageSummary(runId)).rows[0];
  };

  beforeAll(async () => {
    ({ sql } = await import('../apps/api/src/db'));
    await (await import('../apps/api/src/migrate')).migrate();
    service = await import('../apps/api/src/service');
    usage = await import('../apps/api/src/usage');
    await usage.seedPriceBook();
    const { modelCatalogRoutes } = await import('../apps/api/src/model-catalog');
    const { myModelRoutes } = await import('../apps/api/src/my-models-routes');
    const express = createRequire(new URL('../apps/api/package.json', import.meta.url))('express');
    const app = express();
    app.use(express.json());
    const [runner] = await sql`SELECT id FROM runners WHERE is_default`;
    app.use((req: any, _res: unknown, next: () => void) => {
      req.runner = { id: runner.id, isDefault: true };
      next();
    });
    app.use('/api/v1', modelCatalogRoutes, myModelRoutes);
    app.use((await import('../apps/api/src/errors')).errorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
    heartbeat = await sql`SELECT value FROM settings WHERE key='runner'`;
    projectId = randomUUID();
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'my-models',${'/test/' + projectId})`;
  });
  beforeEach(() => online());
  afterAll(async () => {
    server?.close();
    if (heartbeat.length)
      await sql`UPDATE settings SET value=${sql.json(heartbeat[0].value)} WHERE key='runner'`;
    else await sql`DELETE FROM settings WHERE key='runner'`;
    await sql`DELETE FROM settings WHERE key='modelPrices'`;
    await sql`DELETE FROM commands WHERE type='models.list'`;
    await sql`DELETE FROM model_catalogs`;
    await sql`DELETE FROM run_usage WHERE run_id IN (SELECT id FROM runs WHERE project_id=${projectId})`;
    await sql`DELETE FROM events WHERE run_id IN (SELECT id FROM runs WHERE project_id=${projectId})`;
    await sql`DELETE FROM runs WHERE project_id=${projectId}`;
    await sql`DELETE FROM agents WHERE id = ANY(${agents})`;
    await sql`DELETE FROM workspace_models WHERE model_id LIKE ${'%' + tag}`;
    await (await import('../apps/api/src/db')).closeDatabase();
  });

  it('lists what agents and subagents use, and refuses to remove those', async () => {
    await agent(id('agent'), id('sub'));
    const m = await mine('agent');
    expect(m).toMatchObject({ provider: 'anthropic', addedBy: 'agent', price: null });
    expect(m.agents.map((a: any) => a.name)).toEqual([`A ${id('agent')}`]);
    expect((await mine('sub')).agents).toHaveLength(1);
    const refused = await send('DELETE', `/models/${m.id}`);
    expect(refused.status).toBe(400);
    expect(refused.json.error).toContain('Used by A test-agent');
  });

  it('the upgrade fills the list from agents and subagents and marks seeded prices', async () => {
    const { readFile } = await import('node:fs/promises');
    const file = (d: string) =>
      readFile(new URL(`../apps/api/migrations/0095_my_models.${d}.sql`, import.meta.url), 'utf8');
    await agent(id('before'), id('before-sub'));
    const old = new Date(Date.now() - 86400000).toISOString();
    for (const [name, from] of [
      ['shipped', old],
      ['typed', new Date().toISOString()],
    ])
      await sql`INSERT INTO price_book(model_id,valid_from,input_usd_per_mtok,output_usd_per_mtok,cache_write_usd_per_mtok,cache_write_1h_usd_per_mtok,cache_read_usd_per_mtok,source)
        VALUES(${id(name)},${from},1,5,1.25,2,0.1,'x')`;
    const rollback = new Error('rollback');
    const [down, up] = [await file('down'), await file('up')];
    await sql
      .begin(async (tx: any) => {
        await tx.unsafe(down);
        await tx.unsafe(up);
        const rows = await tx`SELECT provider, model_id, added_by FROM workspace_models
          WHERE model_id = ANY(${[id('before'), id('before-sub')]}) ORDER BY model_id`;
        expect(rows.map((r: any) => ({ ...r }))).toEqual([
          { provider: 'anthropic', model_id: id('before'), added_by: 'agent' },
          { provider: 'anthropic', model_id: id('before-sub'), added_by: 'agent' },
        ]);
        const origins = await tx`SELECT origin FROM price_book
          WHERE model_id = ANY(${[id('shipped'), id('typed')]}) ORDER BY model_id`;
        expect(origins.map((r: any) => r.origin)).toEqual(['seed', 'person']);
        throw rollback;
      })
      .catch((e: Error) => {
        if (e !== rollback) throw e;
      });
  });

  it('prices only listed models: new at once, small changes as a new row, equal ones not', async () => {
    await add('steady');
    await sync([listed('steady', 3), listed('unlisted', 3)]);
    expect(await mine('steady')).toMatchObject({
      price: { inputUsdPerMTok: 3, outputUsdPerMTok: 15, origin: 'sync' },
      addedBy: 'person',
    });
    expect(await prices('unlisted')).toHaveLength(0);
    // Priced from the cached list as soon as it is added.
    await add('unlisted');
    expect((await mine('unlisted')).price.inputUsdPerMTok).toBe(3);

    const before = await run(id('steady'));
    expect(before.costUsd).toBeCloseTo(3);
    await sync([listed('steady', 3)]);
    expect(await prices('steady')).toHaveLength(1);
    await sync([listed('steady', 4)]);
    expect((await prices('steady')).map((p: any) => p.input)).toEqual([3, 4]);
    expect((await run(id('steady'))).costUsd).toBeCloseTo(4);
    expect((await usage.runUsageSummary(before.runId)).costUsd).toBeCloseTo(3);
  });

  it('holds a big change until a person answers, and does not ask again for a kept price', async () => {
    await add('jumpy');
    await sync([listed('jumpy', 2)]);
    await sync([listed('jumpy', 4)]);
    let m = await mine('jumpy');
    expect(m.price.inputUsdPerMTok).toBe(2);
    expect(m.held).toMatchObject({ kept: false, rates: { inputUsdPerMTok: 4 } });
    expect((await run(id('jumpy'))).costUsd).toBeCloseTo(2);

    await send('POST', `/models/${m.id}/price`, { action: 'keep_old' });
    await sync([listed('jumpy', 4)]);
    expect((await mine('jumpy')).held.kept).toBe(true);
    // Another price asks again.
    await sync([listed('jumpy', 0)]);
    m = await mine('jumpy');
    expect(m.held).toMatchObject({ kept: false, rates: { inputUsdPerMTok: 0 } });
    await sync([listed('jumpy', 5)]);
    await send('POST', `/models/${m.id}/price`, { action: 'use_new' });
    m = await mine('jumpy');
    expect([m.price.inputUsdPerMTok, m.held]).toEqual([5, null]);
    const again = await send('POST', `/models/${m.id}/price`, { action: 'use_new' });
    expect(again.json.error).toBe('No price is waiting for this model');
  });

  it('never replaces a price set by hand, until the model is automatic again', async () => {
    await add('manual');
    await sync([listed('manual', 3)]);
    await usage.addPrice({
      model: id('manual'),
      validFrom: new Date().toISOString(),
      inputUsdPerMTok: 1,
      outputUsdPerMTok: 1,
      cacheWriteUsdPerMTok: 1,
      cacheWrite1hUsdPerMTok: 1,
      cacheReadUsdPerMTok: 1,
      source: '',
    });
    await sync([listed('manual', 3.5)]);
    const m = await mine('manual');
    expect(m).toMatchObject({ price: { inputUsdPerMTok: 1, origin: 'person' }, held: null });
    // A release that ships a price for it does not take over either.
    await usage.seedPriceBook([
      {
        model: id('manual'),
        validFrom: new Date().toISOString(),
        inputUsdPerMTok: 9,
        outputUsdPerMTok: 9,
        cacheWriteUsdPerMTok: 9,
        cacheWrite1hUsdPerMTok: 9,
        cacheReadUsdPerMTok: 9,
        source: 'https://example.com',
      },
    ]);
    expect((await mine('manual')).price.inputUsdPerMTok).toBe(1);
    await send('POST', `/models/${m.id}/price`, { action: 'automatic' });
    expect((await mine('manual')).price).toMatchObject({ inputUsdPerMTok: 3.5, origin: 'sync' });
  });

  it('keeps prices when the source fails, and says so', async () => {
    await add('kept');
    await sync([listed('kept', 3)]);
    await sync([], 'Could not reach models.dev');
    const view = (await send('GET', '/models')).json;
    expect(view.prices).toMatchObject({ lastError: 'Could not reach models.dev' });
    expect(view.prices.fetchedAt).not.toBeNull();
    expect((await run(id('kept'))).costUsd).toBeCloseTo(3);
  });

  it('adds and prices a model only a run reports; a removed one stays removed', async () => {
    await sync([listed('surprise', 6)]);
    expect((await run(id('surprise'))).costUsd).toBeCloseTo(6);
    const m = await mine('surprise');
    expect(m).toMatchObject({ addedBy: 'run', price: { inputUsdPerMTok: 6 } });
    expect((await send('DELETE', `/models/${m.id}`)).status).toBe(200);
    await run(id('surprise'));
    expect(await mine('surprise')).toBeUndefined();
    // Picking it brings it back.
    await add('surprise');
    expect(await mine('surprise')).toBeDefined();
  });

  it('counts what OpenRouter charged, in the total the top bar and the chart share', async () => {
    const { usageSeries } = await import('../apps/api/src/usage-series');
    const today = async () =>
      (await usageSeries(usageSeriesQuerySchema.parse({ by: 'runtime', bucket: 'day', count: 1 })))
        .total.costUsd;
    const before = await today();
    const row = await run(`vendor/${id('or')}`, 'openrouter', 'openrouter_key');
    expect(row).toMatchObject({ costUsd: null, providerCostUsd: 7 });
    expect((await today()) - before).toBeCloseTo(7);
    const models = (await send('GET', '/models')).json.models;
    expect(models.find((m: any) => m.modelId === `vendor/${id('or')}`)).toMatchObject({
      provider: 'openrouter',
      addedBy: 'run',
    });
  });

  it('checks daily only when updates are on and the list is due; Sync now needs a runner', async () => {
    const { priceTick } = await import('../apps/api/src/model-prices');
    const waiting = async () =>
      (
        await sql`SELECT count(*)::int c FROM commands WHERE type='models.list' AND status='pending' AND payload->>'key'='prices:models_dev'`
      )[0].c;
    await sync([]);
    await priceTick();
    expect(await waiting()).toBe(0);
    await sql`UPDATE model_catalogs SET fetched_at=now()-interval '25 hours', checked_at=now()-interval '25 hours' WHERE key='prices:models_dev'`;
    await send('PUT', '/models/prices', { auto: false });
    await priceTick();
    expect(await waiting()).toBe(0);
    await send('PUT', '/models/prices', { auto: true });
    await priceTick();
    await priceTick();
    expect(await waiting()).toBe(1);
    await online(new Date(Date.now() - 60_000).toISOString());
    expect((await send('POST', '/models/sync', {})).status).toBe(503);
  });

  it('gives the picker my models, their prices and the provider', async () => {
    await add('steady');
    const view = (await send('GET', '/model-catalog?runtime=claude')).json;
    expect(view.provider).toBe('anthropic');
    expect(view.mine).toContain(id('steady'));
    const available = (await send('GET', '/models/available')).json.models;
    // No list has arrived, so the built-in models stand in, with their known prices.
    const opus = available.find((m: any) => m.id === 'claude-opus-5-5');
    expect(opus).toMatchObject({ provider: 'anthropic' });
    expect(opus.inputPrice).toBeGreaterThan(0);
  });
});
