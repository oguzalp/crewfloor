import { z } from 'zod';
import type { CatalogModel } from './models';

/** Whose model ids and prices a model uses (#204). */
export const modelProviderSchema = z.enum(['anthropic', 'openai', 'openrouter']);
export type ModelProvider = z.infer<typeof modelProviderSchema>;

/** The provider behind a runtime and connection kind; null = ids are not from a known provider. */
export function modelProvider(runtime: string, kind: string | null): ModelProvider | null {
  if (runtime === 'openrouter') return 'openrouter';
  if (runtime === 'claude') return kind === 'openrouter_key' ? 'openrouter' : 'anthropic';
  return runtime === 'codex' ? 'openai' : null;
}

export const myModelInputSchema = z
  .object({
    provider: modelProviderSchema,
    modelId: z.string().min(1).max(200).regex(/^\S+$/, 'A model id has no spaces'),
    name: z.string().max(200).nullable().default(null),
  })
  .strict();
export type MyModelInput = z.input<typeof myModelInputSchema>;

/** USD per million tokens, as `price_book` stores them. */
export const modelRatesSchema = z.object({
  inputUsdPerMTok: z.number().nonnegative(),
  outputUsdPerMTok: z.number().nonnegative(),
  cacheWriteUsdPerMTok: z.number().nonnegative(),
  cacheWrite1hUsdPerMTok: z.number().nonnegative(),
  cacheReadUsdPerMTok: z.number().nonnegative(),
});
export type ModelRates = z.infer<typeof modelRatesSchema>;

/** A price the sync did not apply because it changed a lot; `kept` = a person kept the old one. */
export type HeldPrice = { rates: ModelRates; source: string; at: string; kept: boolean };

/**
 * `use_new` and `keep_old` answer a held price; `automatic` takes the source's price again after a
 * price set by hand.
 */
export const modelPriceActionSchema = z
  .object({ action: z.enum(['use_new', 'keep_old', 'automatic']) })
  .strict();
export type ModelPriceAction = z.infer<typeof modelPriceActionSchema>['action'];
export const modelPricePolicySchema = z.object({ auto: z.boolean() }).strict();

export type MyModel = {
  id: string;
  provider: ModelProvider;
  modelId: string;
  name: string | null;
  addedBy: 'person' | 'agent' | 'run';
  /** An alias such as `opus`: priced by the model a run reports. */
  alias: boolean;
  /** `provider`: what OpenRouter lists; its runs count what OpenRouter charged. */
  price: {
    inputUsdPerMTok: number;
    outputUsdPerMTok: number;
    origin: 'seed' | 'sync' | 'person' | 'provider';
    source: string;
  } | null;
  held: HeldPrice | null;
  priceCheckedAt: string | null;
  agents: { id: string; name: string }[];
};

export type MyModelsView = {
  models: MyModel[];
  prices: {
    auto: boolean;
    refreshing: boolean;
    fetchedAt: string | null;
    lastError: string | null;
  };
};
export type AvailableModel = CatalogModel & { provider: ModelProvider };

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
const rateKeys = Object.keys(modelRatesSchema.shape) as (keyof ModelRates)[];
export const sameRates = (a: ModelRates, b: ModelRates) => rateKeys.every((k) => near(a[k], b[k]));

/** A rate that becomes free, or at least doubles or halves, may be a mistake in the source. */
export const bigChange = (from: ModelRates, to: ModelRates) =>
  rateKeys.some((k) =>
    from[k] === 0
      ? to[k] > 0 && !k.startsWith('cache')
      : to[k] >= 2 * from[k] || to[k] <= from[k] / 2,
  );

/**
 * The source's price as full rates, or null without an input and output price. A cache rate the
 * source leaves out stays as it is; for a new model it follows the provider's usual rule.
 * Anthropic's 1-hour cache write is twice the input rate; others have one cache write rate.
 */
export function ratesFrom(
  provider: ModelProvider,
  m: Pick<CatalogModel, 'inputPrice' | 'outputPrice' | 'cacheReadPrice' | 'cacheWritePrice'>,
  current: ModelRates | null,
): ModelRates | null {
  if (m.inputPrice === null || m.outputPrice === null) return null;
  const anthropic = provider === 'anthropic';
  const write =
    m.cacheWritePrice ??
    current?.cacheWriteUsdPerMTok ??
    (anthropic ? m.inputPrice * 1.25 : m.inputPrice);
  return {
    inputUsdPerMTok: m.inputPrice,
    outputUsdPerMTok: m.outputPrice,
    cacheWriteUsdPerMTok: write,
    cacheWrite1hUsdPerMTok: anthropic ? m.inputPrice * 2 : write,
    cacheReadUsdPerMTok: m.cacheReadPrice ?? current?.cacheReadUsdPerMTok ?? m.inputPrice,
  };
}
