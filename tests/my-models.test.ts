import { describe, expect, it } from 'vitest';
import {
  bigChange,
  catalogModelSchema,
  modelProvider,
  ratesFrom,
  type AvailableModel,
  type ModelCatalogView,
  type ModelRates,
} from '../packages/shared/src/index';
import { modelsDevPrices } from '../apps/runner/src/models-list';
import { groupModels } from '../apps/web/components/agents/model-options';
import { searchAvailable } from '../apps/web/components/settings/my-models';

const model = (id: string, name: string | null = null) => catalogModelSchema.parse({ id, name });
const view = (mine: string[]): ModelCatalogView => ({
  runtime: 'openrouter',
  provider: 'openrouter',
  mine,
  source: 'live',
  refreshable: true,
  refreshing: false,
  fetchedAt: null,
  lastError: null,
  models: [
    model('deepseek/deepseek-v4', 'DeepSeek V4'),
    model('anthropic/claude-sonnet-5.6', 'Claude Sonnet 5.6'),
    model('anthropic/claude-opus-5.6', 'Claude Opus 5.6'),
  ],
});
const ids = (list: { id: string }[]) => list.map((m) => m.id);
const rates = (input: number, output = input * 5): ModelRates => ({
  inputUsdPerMTok: input,
  outputUsdPerMTok: output,
  cacheWriteUsdPerMTok: input * 1.25,
  cacheWrite1hUsdPerMTok: input * 2,
  cacheReadUsdPerMTok: input / 10,
});

describe('model picker groups (#204)', () => {
  it('shows only My models until something is typed, then searches every model', () => {
    const v = view(['anthropic/claude-opus-5.6']);
    const empty = groupModels(v, ' ');
    expect([ids(empty.mine), ids(empty.rest), empty.hidden]).toEqual([
      ['anthropic/claude-opus-5.6'],
      [],
      2,
    ]);
    expect(ids(groupModels(v, 'deep').rest)).toEqual(['deepseek/deepseek-v4']);
    expect(ids(groupModels(v, 'sonn').rest)).toEqual(['anthropic/claude-sonnet-5.6']);
    expect(ids(groupModels(v, 'op').mine)).toEqual(['anthropic/claude-opus-5.6']);
    const claude = groupModels(v, 'claude');
    expect([claude.mine.length, claude.rest.length]).toEqual([1, 1]);
  });
  it('shows the whole list while none of it is in My models', () => {
    expect(groupModels(view(['other/model']), '')).toMatchObject({ mine: [], hidden: 0 });
    expect(groupModels(view([]), '').rest).toHaveLength(3);
  });
  it('searches every provider for Add model, without the listed ones', () => {
    const all: AvailableModel[] = [
      { ...model('claude-opus-5-6'), provider: 'anthropic' },
      { ...model('anthropic/claude-opus-5.6'), provider: 'openrouter' },
    ];
    const mine = [{ provider: 'anthropic', modelId: 'claude-opus-5-6' }] as any;
    expect(searchAvailable(all, mine, 'opus').map((m) => m.provider)).toEqual(['openrouter']);
    expect(searchAvailable(all, mine, '')).toEqual([]);
  });
  it('knows whose ids a runtime uses', () => {
    expect(modelProvider('claude', 'openrouter_key')).toBe('openrouter');
    expect(modelProvider('claude', null)).toBe('anthropic');
    expect(modelProvider('codex', null)).toBe('openai');
    expect(modelProvider('acp', null)).toBeNull();
  });
});

describe('prices (#204)', () => {
  it('reads Anthropic and OpenAI prices from models.dev and sends nothing but the request', async () => {
    const calls: [string, RequestInit][] = [];
    const reply = (body: unknown) =>
      (async (url: string, init: RequestInit) => {
        calls.push([url, init]);
        return new Response(JSON.stringify(body));
      }) as unknown as typeof fetch;
    const list = await modelsDevPrices(
      reply({
        anthropic: {
          models: {
            'claude-x': {
              name: 'Claude X',
              cost: { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25 },
            },
            'claude-free-of-price': { name: 'No price' },
          },
        },
        openai: { models: { 'gpt-x': { cost: { input: 1, output: 4 } } } },
        someone: { models: 'ignored' },
      }),
    );
    expect(list).toMatchObject([
      { id: 'anthropic/claude-x', inputPrice: 5, cacheReadPrice: 0.5, cacheWritePrice: 6.25 },
      { id: 'openai/gpt-x', outputPrice: 4, cacheReadPrice: null },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe('https://models.dev/api.json');
    expect(calls[0][1].body).toBeUndefined();
    await expect(modelsDevPrices(reply({ anthropic: 'broken' }))).rejects.toThrow('models.dev');
    await expect(
      modelsDevPrices(
        reply({
          anthropic: { models: { a: { cost: { input: -1, output: 1 } } } },
          openai: { models: {} },
        }),
      ),
    ).rejects.toThrow('models.dev');
  });
  it('fills the rates a source leaves out', () => {
    const listed = (over: object) => catalogModelSchema.parse({ id: 'x', ...over });
    expect(ratesFrom('anthropic', listed({ inputPrice: 4, outputPrice: 20 }), null)).toEqual({
      inputUsdPerMTok: 4,
      outputUsdPerMTok: 20,
      cacheWriteUsdPerMTok: 5,
      cacheWrite1hUsdPerMTok: 8,
      cacheReadUsdPerMTok: 4,
    });
    expect(ratesFrom('openai', listed({ inputPrice: 4, outputPrice: 20 }), rates(4))).toMatchObject(
      { cacheReadUsdPerMTok: 0.4, cacheWrite1hUsdPerMTok: 5 },
    );
    expect(ratesFrom('openai', listed({ inputPrice: 4 }), null)).toBeNull();
  });
  it.each([
    [10, 10, false],
    [10, 19.9, false],
    [10, 20, true],
    [10, 5.1, false],
    [10, 5, true],
    [10, 0, true],
    [0, 3, true],
  ])('a price from %s to %s is a big change: %s', (from, to, big) => {
    expect(bigChange(rates(from), rates(to))).toBe(big);
  });
});
