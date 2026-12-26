import { Router } from 'express';
import { z } from 'zod';
import {
  builtinModels,
  modelAliases,
  modelPriceActionSchema,
  PRICE_LIST_KEY,
  type AvailableModel,
  type MyModel,
  type MyModelsView,
} from '@crewfloor/shared';
import { loadAllLists } from './model-catalog.js';
import { enqueuePriceList, pendingKeys, runnerIsOnline } from './model-lists.js';
import {
  applyPrices,
  autoPrices,
  decidePrice,
  priceFor,
  priceList,
  setAutoPrices,
  withPrices,
} from './model-prices.js';
import {
  addMyModel,
  adoptAgentModels,
  agentsByModel,
  catalogedModels,
  listedModels,
  removeMyModel,
} from './my-models.js';
import { db } from './db.js';

/** Settings → Models (#204): the workspace's models, their prices and the search to add one. */
export const myModelRoutes = Router();

const modelId = (raw: unknown) => z.guid().parse(raw);
const aliases = Object.values(modelAliases).flat();

async function price(
  m: Awaited<ReturnType<typeof listedModels>>[number],
  listed: AvailableModel | undefined,
): Promise<MyModel['price']> {
  const row = await priceFor(db, m.modelId, new Date());
  if (row) return row;
  if (m.provider !== 'openrouter' || !listed) return null;
  if (listed.inputPrice === null || listed.outputPrice === null) return null;
  return {
    inputUsdPerMTok: listed.inputPrice,
    outputUsdPerMTok: listed.outputPrice,
    origin: 'provider',
    source: 'https://openrouter.ai/models',
  };
}

async function view(): Promise<MyModelsView> {
  await adoptAgentModels();
  const [rows, agents, catalog, list, auto, pending] = await Promise.all([
    listedModels(),
    agentsByModel(),
    catalogedModels(),
    priceList(),
    autoPrices(),
    pendingKeys(),
  ]);
  const known = new Map(catalog.map((m) => [`${m.provider}/${m.id}`, m]));
  const models = await Promise.all(
    rows.map(async (m): Promise<MyModel> => {
      const key = `${m.provider}/${m.modelId}`;
      const p = await price(m, known.get(key));
      return {
        id: m.id,
        provider: m.provider,
        modelId: m.modelId,
        name: m.name ?? known.get(key)?.name ?? null,
        addedBy: m.addedBy,
        alias: aliases.includes(m.modelId),
        price: p && {
          inputUsdPerMTok: p.inputUsdPerMTok,
          outputUsdPerMTok: p.outputUsdPerMTok,
          origin: p.origin,
          source: p.source,
        },
        held: m.heldPrice,
        priceCheckedAt: m.priceCheckedAt?.toISOString() ?? null,
        agents: agents.get(key) ?? [],
      };
    }),
  );
  return {
    models,
    prices: {
      auto,
      refreshing: pending.has(PRICE_LIST_KEY),
      fetchedAt: list.row?.fetchedAt?.toISOString() ?? null,
      lastError: list.row?.lastError ?? null,
    },
  };
}

myModelRoutes.get('/models', async (_req, res) => {
  res.json(await view());
});

/** Until a provider's list has arrived, its built-in models stand in. */
myModelRoutes.get('/models/available', async (_req, res) => {
  await loadAllLists();
  const listed = await catalogedModels();
  const builtin = (['anthropic', 'openai'] as const).flatMap((provider) =>
    listed.some((m) => m.provider === provider)
      ? []
      : builtinModels(provider === 'openai' ? 'codex' : 'claude').map((m) => ({ ...m, provider })),
  );
  const all = [...listed, ...builtin];
  const models = await Promise.all(
    (['anthropic', 'openai', 'openrouter'] as const).map(async (provider) =>
      (
        await withPrices(
          provider,
          all.filter((m) => m.provider === provider),
        )
      ).map((m): AvailableModel => ({ ...m, provider })),
    ),
  );
  res.json({ models: models.flat() });
});

myModelRoutes.post('/models', async (req, res) => {
  const row = await addMyModel(req.body);
  await applyPrices([row.id]);
  // No list yet: its arrival prices the model.
  if (!(await priceList()).row?.fetchedAt && (await runnerIsOnline())) await enqueuePriceList();
  res.status(201).json({ id: row.id });
});

myModelRoutes.post('/models/sync', async (_req, res) => {
  if (!(await runnerIsOnline())) {
    res.status(503).json({ error: 'The runner is offline' });
    return;
  }
  await enqueuePriceList();
  res.status(202).json({ ok: true });
});

myModelRoutes.put('/models/prices', async (req, res) => {
  res.json(await setAutoPrices(req.body));
});

myModelRoutes.post('/models/:id/price', async (req, res) => {
  await decidePrice(modelId(req.params.id), modelPriceActionSchema.parse(req.body).action);
  res.json({ ok: true });
});

myModelRoutes.delete('/models/:id', async (req, res) => {
  await removeMyModel(modelId(req.params.id));
  res.json({ ok: true });
});
