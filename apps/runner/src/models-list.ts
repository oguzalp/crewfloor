import { z } from 'zod';
import {
  MODEL_CATALOG_MAX,
  redact,
  type CatalogModel,
  type ModelsListCommand,
  type ModelsListResult,
} from '@crewfloor/shared';
import { openrouterBase, resolveSecret } from './config.js';
import { claudeLocalModels, type SupportedModels } from './claude-models.js';
import { CodexRPC } from './codex.js';
import { opencodeModelIds, type OpencodeCommand } from './opencode-models.js';
import { parseReply, safeJson, send } from './tracker-http.js';

const ANTHROPIC_API = 'https://api.anthropic.com';
// A provider that keeps paging is cut off here rather than looping.
const MAX_PAGES = 20;
const UA = { 'User-Agent': 'crewfloor', Accept: 'application/json' };

const model = (m: Partial<CatalogModel> & { id: string }): CatalogModel => ({
  name: null,
  contextLength: null,
  inputPrice: null,
  outputPrice: null,
  cacheReadPrice: null,
  cacheWritePrice: null,
  isDefault: false,
  ...m,
  id: m.id.slice(0, 200),
  ...(m.name ? { name: m.name.slice(0, 200) } : {}),
});

async function getJson(provider: string, request: typeof fetch, url: string, headers: HeadersInit) {
  const response = await send(provider, request, url, { headers, redirect: 'manual' }, 'models');
  if (response.status === 401 || response.status === 403)
    throw new Error(`${provider} rejected the key (HTTP ${response.status})`);
  if (!response.ok) throw new Error(`${provider} answered HTTP ${response.status}`);
  const json = safeJson(await response.text());
  if (json === undefined) throw new Error(`${provider} sent invalid JSON`);
  return json;
}

const anthropicPage = z.object({
  data: z.array(z.object({ id: z.string(), display_name: z.string().nullish() })),
  has_more: z.boolean().nullish(),
  last_id: z.string().nullish(),
});

/** GET /v1/models, every page, newest first as Anthropic lists them. */
export async function anthropicModels(key: string, request: typeof fetch = fetch) {
  const headers = { ...UA, 'x-api-key': key, 'anthropic-version': '2023-06-01' };
  const out: CatalogModel[] = [];
  let after: string | null | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = `${ANTHROPIC_API}/v1/models?limit=1000${after ? `&after_id=${encodeURIComponent(after)}` : ''}`;
    const json = await getJson('Anthropic', request, url, headers);
    const reply = parseReply('Anthropic', anthropicPage, json, 'model list');
    out.push(...reply.data.map((m) => model({ id: m.id, name: m.display_name ?? null })));
    if (!reply.has_more || !reply.last_id) break;
    after = reply.last_id;
  }
  return out;
}

const price = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((x) => {
    const n = x === null || x === undefined ? NaN : Number(x);
    // Per token in the reply; per million in the catalog. Negative means "varies" (openrouter/auto).
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e6 * 10_000) / 10_000 : null;
  });
const openrouterList = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      name: z.string().nullish(),
      context_length: z.number().nullish(),
      pricing: z
        .object({
          prompt: price,
          completion: price,
          input_cache_read: price,
          input_cache_write: price,
        })
        .nullish(),
    }),
  ),
});

/** GET /api/v1/models; `anthropicOnly` for the Claude Agent SDK, which takes Anthropic models only. */
export async function openrouterModels(
  connection: { baseUrl: string | null } | null,
  key: string | null,
  anthropicOnly: boolean,
  request: typeof fetch = fetch,
) {
  const base = openrouterBase(connection?.baseUrl);
  // The list is public; a key is sent when there is one, so a proxy that needs it still answers.
  const json = await getJson('OpenRouter', request, `${base}/v1/models`, {
    ...UA,
    ...(key ? { Authorization: `Bearer ${key}` } : {}),
  });
  const { data } = parseReply('OpenRouter', openrouterList, json, 'model list');
  return data
    .filter((m) => !anthropicOnly || m.id.startsWith('anthropic/'))
    .map((m) =>
      model({
        id: m.id,
        name: m.name ?? null,
        contextLength:
          m.context_length && Number.isInteger(m.context_length) && m.context_length > 0
            ? m.context_length
            : null,
        inputPrice: m.pricing?.prompt ?? null,
        outputPrice: m.pricing?.completion ?? null,
        cacheReadPrice: m.pricing?.input_cache_read ?? null,
        cacheWritePrice: m.pricing?.input_cache_write ?? null,
      }),
    );
}

const MODELS_DEV = 'https://models.dev/api.json';
const rate = z.number().nonnegative().nullish();
const modelsDevProvider = z.object({
  models: z.record(
    z.string(),
    z.object({
      name: z.string().nullish(),
      cost: z.object({ input: rate, output: rate, cache_read: rate, cache_write: rate }).nullish(),
    }),
  ),
});
const modelsDevList = z.object({ anthropic: modelsDevProvider, openai: modelsDevProvider });

/**
 * models.dev's public price list (#204): Anthropic's and OpenAI's own model lists have no prices.
 * USD per million tokens; ids are `<provider>/<model id>`. Nothing about the workspace is sent.
 */
export async function modelsDevPrices(request: typeof fetch = fetch) {
  const json = await getJson('models.dev', request, MODELS_DEV, UA);
  const list = parseReply('models.dev', modelsDevList, json, 'price list');
  return (['anthropic', 'openai'] as const).flatMap((provider) =>
    Object.entries(list[provider].models)
      .filter(([, m]) => m.cost)
      .map(([id, m]) =>
        model({
          id: `${provider}/${id}`,
          name: m.name ?? null,
          inputPrice: m.cost?.input ?? null,
          outputPrice: m.cost?.output ?? null,
          cacheReadPrice: m.cost?.cache_read ?? null,
          cacheWritePrice: m.cost?.cache_write ?? null,
        }),
      ),
  );
}

const codexPage = z.object({
  data: z.array(
    z.object({
      id: z.string().nullish(),
      model: z.string().nullish(),
      displayName: z.string().nullish(),
      hidden: z.boolean().nullish(),
      isDefault: z.boolean().nullish(),
    }),
  ),
  nextCursor: z.string().nullish(),
});

type CodexClient = Pick<CodexRPC, 'initialize' | 'request' | 'close'>;

/** `model/list` on `codex app-server`, with the CLI's own sign-in; hidden models are left out. */
export async function codexModels(client: () => CodexClient = () => new CodexRPC()) {
  const rpc = client();
  try {
    await rpc.initialize();
    const out: CatalogModel[] = [];
    let cursor: string | null | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const reply = parseReply(
        'Codex',
        codexPage,
        await rpc.request('model/list', { limit: 100, ...(cursor ? { cursor } : {}) }),
        'model list',
      );
      for (const m of reply.data) {
        const id = m.model ?? m.id;
        if (id && !m.hidden)
          out.push(model({ id, name: m.displayName ?? null, isDefault: m.isDefault === true }));
      }
      if (!reply.nextCursor) break;
      cursor = reply.nextCursor;
    }
    return out;
  } finally {
    rpc.close();
  }
}

/**
 * Lists the models a connection can use. Always resolves: a failure is one line without the key.
 * Duplicates are dropped and the list is capped, so the reply always passes the API's schema.
 */
export async function listModels(
  command: ModelsListCommand,
  deps: {
    request?: typeof fetch;
    codex?: () => CodexClient;
    claude?: SupportedModels;
    opencode?: OpencodeCommand;
  } = {},
): Promise<Omit<ModelsListResult, 'commandId'>> {
  const request = deps.request ?? fetch;
  let key: string | undefined;
  try {
    let models: CatalogModel[];
    if (command.source === 'codex') models = await codexModels(deps.codex);
    else if (command.source === 'claude_local') models = await claudeLocalModels(deps.claude);
    else if (command.source === 'acp_local')
      models = (await opencodeModelIds(deps.opencode)).map((id) => model({ id }));
    else if (command.source === 'models_dev') models = await modelsDevPrices(request);
    else if (command.source === 'openrouter' && !command.connection)
      models = await openrouterModels(null, null, false, request);
    else {
      if (!command.connection) throw new Error('This model list needs a connection');
      key = resolveSecret(command.connection);
      models =
        command.source === 'anthropic' || command.source === 'acp_anthropic'
          ? await anthropicModels(key, request)
          : await openrouterModels(
              command.connection,
              key,
              command.source === 'openrouter_anthropic',
              request,
            );
    }
    // OpenCode's ids are the provider's with its name in front.
    const prefix = { acp_openrouter: 'openrouter/', acp_anthropic: 'anthropic/' }[
      command.source as string
    ];
    if (prefix) models = models.map((m) => model({ ...m, id: prefix + m.id }));
    const seen = new Set<string>();
    const unique = models.filter((m) => !seen.has(m.id) && seen.add(m.id));
    if (!unique.length) throw new Error('The provider listed no models');
    return { models: unique.slice(0, MODEL_CATALOG_MAX), error: null };
  } catch (e) {
    let message = e instanceof Error ? e.message : String(e);
    if (key) message = message.split(key).join('[REDACTED]');
    return { models: [], error: redact(message).split('\n')[0].slice(0, 500) };
  }
}
