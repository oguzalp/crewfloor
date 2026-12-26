import { and, desc, eq, inArray, isNull, lte, sql as dsql } from 'drizzle-orm';
import {
  bigChange,
  modelPricePolicySchema,
  PRICE_LIST_KEY,
  ratesFrom,
  sameRates,
  type CatalogModel,
  type ModelPriceAction,
  type ModelProvider,
  type ModelRates,
} from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import { due, enqueuePriceList, runnerIsOnline } from './model-lists.js';
import { adoptAgentModels, myModel, storedModels } from './my-models.js';
import * as s from './schema.js';

/**
 * Prices for My models (#204), from the cached models.dev list. `price_book` stays append-only: a
 * change is a new row from now on, so past runs keep their cost. OpenRouter models have no rows
 * here, because their runs record what OpenRouter charged.
 */
const SOURCE = 'https://models.dev';
const POLICY_KEY = 'modelPrices';
type Listed = typeof s.workspaceModels.$inferSelect;

/** The price valid at a time: the exact id, or the longest id that prefixes it. */
export async function priceFor(tx: Tx | typeof db, key: string, at: Date) {
  if (!key) return undefined;
  const [price] = await tx
    .select()
    .from(s.priceBook)
    .where(
      and(
        lte(s.priceBook.validFrom, at),
        dsql`(${s.priceBook.modelId} = ${key} OR starts_with(${key}, ${s.priceBook.modelId} || '-'))`,
      ),
    )
    .orderBy(dsql`length(${s.priceBook.modelId}) DESC`, desc(s.priceBook.validFrom))
    .limit(1);
  return price;
}

export async function autoPrices() {
  const [row] = await db.select().from(s.settings).where(eq(s.settings.key, POLICY_KEY));
  return modelPricePolicySchema.catch({ auto: true }).parse(row?.value).auto;
}

export async function setAutoPrices(raw: unknown) {
  const value = modelPricePolicySchema.parse(raw);
  await db
    .insert(s.settings)
    .values({ key: POLICY_KEY, value })
    .onConflictDoUpdate({ target: s.settings.key, set: { value } });
  return value;
}

export async function priceList(tx: Tx | typeof db = db) {
  const [row] = await tx
    .select()
    .from(s.modelCatalogs)
    .where(eq(s.modelCatalogs.key, PRICE_LIST_KEY));
  const models = new Map(storedModels.parse(row?.models ?? []).map((m) => [m.id, m]));
  return {
    row,
    find: (provider: ModelProvider, modelId: string): CatalogModel | undefined =>
      models.get(`${provider}/${modelId}`),
  };
}

const addSynced = (tx: Tx | typeof db, modelId: string, rates: ModelRates, validFrom: Date) =>
  tx
    .insert(s.priceBook)
    .values({ ...rates, modelId, validFrom, source: SOURCE, origin: 'sync' })
    .onConflictDoNothing();

/** The first price of a model a run just reported, from the run's start, so that run is priced. */
export async function firstPrice(tx: Tx, provider: ModelProvider, modelId: string, at: Date) {
  if (provider === 'openrouter' || !modelId) return undefined;
  const [known] = await tx
    .select({ id: s.priceBook.id })
    .from(s.priceBook)
    .where(eq(s.priceBook.modelId, modelId))
    .limit(1);
  const listed = known ? undefined : (await priceList(tx)).find(provider, modelId);
  const rates = listed && ratesFrom(provider, listed, null);
  if (!rates) return undefined;
  await addSynced(tx, modelId, rates, at);
  return priceFor(tx, modelId, at);
}

/**
 * Fills in what a provider's own list leaves out, for display: the price in force, else the one on
 * the price list. OpenRouter's list has its prices.
 */
export async function withPrices(provider: ModelProvider, models: CatalogModel[]) {
  if (provider === 'openrouter') return models;
  const [list, book] = await Promise.all([
    priceList(),
    db
      .selectDistinctOn([s.priceBook.modelId])
      .from(s.priceBook)
      .where(lte(s.priceBook.validFrom, new Date()))
      .orderBy(s.priceBook.modelId, desc(s.priceBook.validFrom)),
  ]);
  const current = new Map(book.map((p) => [p.modelId, p]));
  return models.map((m) => {
    const price = current.get(m.id);
    const listed = list.find(provider, m.id);
    return {
      ...m,
      inputPrice: price?.inputUsdPerMTok ?? listed?.inputPrice ?? null,
      outputPrice: price?.outputUsdPerMTok ?? listed?.outputPrice ?? null,
    };
  });
}

/** Brings the prices of My models (or only `ids`) up to the cached list. */
export async function applyPrices(ids?: string[], now = new Date()) {
  if (!ids) await adoptAgentModels();
  const list = await priceList();
  if (!list.row?.fetchedAt) return;
  const models = await db
    .select()
    .from(s.workspaceModels)
    .where(
      and(
        isNull(s.workspaceModels.removedAt),
        inArray(s.workspaceModels.provider, ['anthropic', 'openai']),
        ids ? inArray(s.workspaceModels.id, ids) : undefined,
      ),
    );
  for (const m of models) {
    const listed = list.find(m.provider, m.modelId);
    if (listed) await applyPrice(m, listed, list.row.fetchedAt, now);
  }
}

async function applyPrice(m: Listed, listed: CatalogModel, checkedAt: Date, now: Date) {
  const current = await priceFor(db, m.modelId, now);
  const rates = ratesFrom(m.provider, listed, current ?? null);
  if (!rates || current?.origin === 'person') return;
  const set = (heldPrice: Listed['heldPrice']) =>
    db
      .update(s.workspaceModels)
      .set({ heldPrice, priceCheckedAt: checkedAt })
      .where(eq(s.workspaceModels.id, m.id));
  if (current && sameRates(current, rates)) return set(null);
  if (current && bigChange(current, rates)) {
    // The same price again: keep the time it was seen and a person's "keep old".
    if (m.heldPrice && sameRates(m.heldPrice.rates, rates)) return set(m.heldPrice);
    return set({ rates, source: SOURCE, at: now.toISOString(), kept: false });
  }
  await addSynced(db, m.modelId, rates, now);
  return set(null);
}

export async function decidePrice(id: string, action: ModelPriceAction) {
  const m = await myModel(id);
  const update = (heldPrice: Listed['heldPrice']) =>
    db.update(s.workspaceModels).set({ heldPrice }).where(eq(s.workspaceModels.id, id));
  if (action === 'automatic') {
    const listed = (await priceList()).find(m.provider, m.modelId);
    const rates = listed && ratesFrom(m.provider, listed, null);
    if (!rates) throw new Error('models.dev has no price for this model');
    await addSynced(db, m.modelId, rates, new Date());
    await update(null);
    return;
  }
  if (!m.heldPrice) throw new Error('No price is waiting for this model');
  if (action === 'keep_old') {
    await update({ ...m.heldPrice, kept: true });
    return;
  }
  await addSynced(db, m.modelId, m.heldPrice.rates, new Date());
  await update(null);
}

/** The daily check, from the worker: loads the price list when it is due and updates are on. */
export async function priceTick() {
  // Every few seconds, so without reading the list itself.
  const [row] = await db
    .select({ fetchedAt: s.modelCatalogs.fetchedAt, checkedAt: s.modelCatalogs.checkedAt })
    .from(s.modelCatalogs)
    .where(eq(s.modelCatalogs.key, PRICE_LIST_KEY));
  if (!due(row) || !(await autoPrices()) || !(await runnerIsOnline())) return;
  await enqueuePriceList();
}
