import { Router } from 'express';
import { and, eq } from 'drizzle-orm';
import {
  PRICE_LIST_KEY,
  mergeModels,
  modelCatalogKey,
  modelCatalogQuerySchema,
  modelProvider,
  modelSource,
  modelsListCommandSchema,
  modelsListResultSchema,
  redact,
  runtimeCatalog,
  type ModelCatalogView,
  type Runtime,
} from '@crewfloor/shared';
import { db } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { sealedTo } from './connection-test.js';
import { due, enqueueList, pendingKeys, runnerIsOnline } from './model-lists.js';
import { applyPrices, withPrices } from './model-prices.js';
import { adoptAgentModels, listedModels, storedModels } from './my-models.js';

/**
 * Live model lists (#103). Only the runner can use a key, so it asks the provider (`models.list`)
 * and posts the list back; the API keeps the last good list per runtime and connection and serves
 * the built-in list until one arrives.
 */
export const modelCatalogRoutes = Router();

type Target = {
  runtime: Runtime;
  key: string;
  connection: typeof s.connections.$inferSelect | null;
  source: ReturnType<typeof modelSource>;
};

async function target(runtime: Runtime, connectionId: string | null): Promise<Target> {
  let connection: Target['connection'] = null;
  if (connectionId) {
    [connection] = await db.select().from(s.connections).where(eq(s.connections.id, connectionId));
    if (!connection) throw new NotFoundError('Connection not found');
    if (!(runtimeCatalog[runtime].connections as string[]).includes(connection.kind))
      throw new Error(`This connection cannot be used with ${runtime}`);
  }
  return {
    runtime,
    key: modelCatalogKey(runtime, connectionId),
    connection,
    source: modelSource(runtime, connection?.kind ?? null),
  };
}

async function enqueue(t: Target) {
  if (!t.source) throw new Error('This runtime and connection have no model list to load');
  const c = t.connection;
  const connection = c && {
    name: c.name,
    kind: c.kind,
    credentialRef: c.credentialRef,
    sealed: c.sealedSecret,
    keyId: c.keyId,
    baseUrl: c.baseUrl,
  };
  await enqueueList({ key: t.key, source: t.source, connection }, await sealedTo(c?.keyId ?? null));
}

async function view(t: Target): Promise<ModelCatalogView> {
  const [row] = await db.select().from(s.modelCatalogs).where(eq(s.modelCatalogs.key, t.key));
  const live = storedModels.parse(row?.models ?? []);
  const provider = modelProvider(t.runtime, t.connection?.kind ?? null);
  const models = mergeModels(t.runtime, live);
  await adoptAgentModels();
  return {
    runtime: t.runtime,
    provider,
    mine: (await listedModels()).filter((m) => m.provider === provider).map((m) => m.modelId),
    source: live.length ? 'live' : 'builtin',
    refreshable: t.source !== null,
    refreshing: t.source !== null && (await pendingKeys()).has(t.key),
    fetchedAt: row?.fetchedAt?.toISOString() ?? null,
    lastError: row?.lastError ?? null,
    models: provider ? await withPrices(provider, models) : models,
  };
}

async function loadIfDue(t: Target) {
  if (!t.source) return;
  const [row] = await db.select().from(s.modelCatalogs).where(eq(s.modelCatalogs.key, t.key));
  if (due(row) && (await runnerIsOnline())) await enqueue(t);
}

/** Loads the missing or day-old list of every connection and sign-in, for a search over all (#204). */
export async function loadAllLists() {
  const connections = await db
    .select({ id: s.connections.id, kind: s.connections.kind })
    .from(s.connections);
  await loadIfDue(await target('claude', null));
  await loadIfDue(await target('codex', null));
  for (const c of connections)
    for (const runtime of ['claude', 'openrouter'] as const) {
      // The Claude runtime's OpenRouter list is a part of OpenRouter's own.
      if (runtime === 'claude' && c.kind === 'openrouter_key') continue;
      if ((runtimeCatalog[runtime].connections as string[]).includes(c.kind))
        await loadIfDue(await target(runtime, c.id));
    }
}

// Opening a picker loads a missing or day-old list in the background; the reply is what is cached.
modelCatalogRoutes.get('/model-catalog', async (req, res) => {
  const query = modelCatalogQuerySchema.parse({
    runtime: req.query.runtime,
    connectionId: req.query.connectionId || null,
  });
  const t = await target(query.runtime, query.connectionId);
  await loadIfDue(t);
  res.json(await view(t));
});

modelCatalogRoutes.post('/model-catalog/refresh', async (req, res) => {
  const body = modelCatalogQuerySchema.parse(req.body);
  const t = await target(body.runtime, body.connectionId);
  if (!(await runnerIsOnline())) {
    res.status(503).json({ error: 'The runner is offline' });
    return;
  }
  await enqueue(t);
  res.status(202).json(await view(t));
});

/**
 * The runner's answer. Applied only when the command went to this runner and the connection still
 * holds the key it listed with; a late answer for an edited or deleted connection is dropped.
 * A failure keeps the last good list and records the error.
 */
modelCatalogRoutes.post('/runner/model-catalog', async (req, res) => {
  const result = modelsListResultSchema.parse(req.body);
  const [command] = await db
    .select()
    .from(s.commands)
    .where(and(eq(s.commands.id, result.commandId), eq(s.commands.type, 'models.list')));
  const [defaultRunner] = await db
    .select({ id: s.runners.id })
    .from(s.runners)
    .where(eq(s.runners.isDefault, true));
  if (!command || (command.runnerId ?? defaultRunner?.id) !== req.runner!.id) {
    res.json({ ok: true, applied: false });
    return;
  }
  const payload = modelsListCommandSchema.parse(command.payload);
  const [runtime, owner] = payload.key.split(':') as [Runtime, string];
  let connectionId: string | null = null;
  if (payload.connection) {
    connectionId = owner;
    const [c] = await db.select().from(s.connections).where(eq(s.connections.id, owner));
    if (
      !c ||
      c.kind !== payload.connection.kind ||
      c.credentialRef !== payload.connection.credentialRef ||
      (c.sealedSecret ?? null) !== (payload.connection.sealed ?? null) ||
      c.baseUrl !== payload.connection.baseUrl
    ) {
      res.json({ ok: true, applied: false });
      return;
    }
  }
  const now = new Date();
  const error =
    result.error === null ? null : redact(result.error).replace(/\s+/g, ' ').slice(0, 1000);
  const update =
    error === null
      ? { models: result.models, fetchedAt: now, lastError: null, checkedAt: now, updatedAt: now }
      : { lastError: error, checkedAt: now, updatedAt: now };
  await db
    .insert(s.modelCatalogs)
    .values({ key: payload.key, runtime, connectionId, ...update })
    .onConflictDoUpdate({ target: s.modelCatalogs.key, set: update });
  await db.update(s.commands).set({ status: 'done' }).where(eq(s.commands.id, command.id));
  if (error === null && payload.key === PRICE_LIST_KEY) await applyPrices();
  res.json({ ok: true, applied: true });
});
