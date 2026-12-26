import type { AvailableModel, ModelProvider, ModelRates, MyModel } from '@crewfloor/shared';
import { matchModel } from '../agents/model-options';
import { usd } from '../shell/lib/format';

export const providerNames: Record<ModelProvider, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
};

type InOut = Pick<ModelRates, 'inputUsdPerMTok' | 'outputUsdPerMTok'>;
/** Input / output, USD per million tokens. */
export const priceText = (p: InOut) => `${usd(p.inputUsdPerMTok)} / ${usd(p.outputUsdPerMTok)}`;

const origins = {
  seed: 'Came with Crewfloor',
  sync: 'models.dev',
  person: 'Set by hand',
  provider: 'OpenRouter',
};

export function priceSource(m: MyModel) {
  if (m.price) return origins[m.price.origin];
  if (m.alias) return 'Priced by the model it runs';
  return m.provider === 'openrouter' ? 'OpenRouter reports the cost of each run' : 'No price found';
}

/** Models of any provider that match the search and are not listed yet. */
export function searchAvailable(models: AvailableModel[], mine: MyModel[], search: string) {
  if (!search.trim()) return [];
  const listed = new Set(mine.map((m) => `${m.provider}/${m.modelId}`));
  return models
    .filter((m) => !listed.has(`${m.provider}/${m.id}`) && matchModel(m, search))
    .slice(0, 100);
}
