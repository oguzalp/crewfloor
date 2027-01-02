import { z } from 'zod';
import { connectionKindSchema, runtimeCatalog, runtimeSchema, type Runtime } from './agents';
import type { ModelProvider } from './my-models';
import { credentialCarrierSchema } from './sealed';

/**
 * Live model catalogs (#103): the runner asks the provider which models a connection can use, the
 * API caches the answer per runtime and connection, and the editor falls back to the built-in list
 * (`runtimeCatalog[runtime].models`) while there is none.
 */
export const MODEL_CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
export const MODEL_CATALOG_MAX = 5000;

export const catalogModelSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().max(200).nullable().default(null),
  contextLength: z.number().int().nonnegative().nullable().default(null),
  // USD per million tokens, as the provider lists it.
  inputPrice: z.number().nonnegative().nullable().default(null),
  outputPrice: z.number().nonnegative().nullable().default(null),
  cacheReadPrice: z.number().nonnegative().nullable().default(null),
  cacheWritePrice: z.number().nonnegative().nullable().default(null),
  isDefault: z.boolean().default(false),
});
export type CatalogModel = z.infer<typeof catalogModelSchema>;

/**
 * Which provider list a runtime and connection kind read; `null` = no list API, built-in only.
 * `claude_local` asks Claude Code itself for the host sign-in's `/model` list.
 */
export type ModelSource =
  | 'anthropic'
  | 'openrouter'
  | 'openrouter_anthropic'
  | 'codex'
  | 'claude_local'
  | 'acp_openrouter'
  | 'acp_anthropic'
  | 'acp_local';
export function modelSource(runtime: Runtime, kind: string | null): ModelSource | null {
  // OpenRouter's list is public: it loads without a connection too.
  if (runtime === 'openrouter')
    return kind === null || kind === 'openrouter_key' ? 'openrouter' : null;
  // #114: OpenCode puts the provider first (`openrouter/<id>`); without a connection it lists itself.
  if (runtime === 'acp') {
    if (kind === null) return 'acp_local';
    if (kind === 'openrouter_key') return 'acp_openrouter';
    return kind === 'anthropic_key' ? 'acp_anthropic' : null;
  }
  if (runtime === 'codex') return kind === null || kind === 'codex_local_login' ? 'codex' : null;
  if (kind === 'anthropic_key') return 'anthropic';
  if (kind === 'openrouter_key') return 'openrouter_anthropic';
  return kind === null || kind === 'claude_local_login' ? 'claude_local' : null;
}

/** One cache row per runtime and connection; the CLI's own sign-in shares `local`. */
export const modelCatalogKey = (runtime: Runtime, connectionId: string | null) =>
  `${runtime}:${connectionId ?? 'local'}`;

/** The models.dev price list's cache row; its ids are `<provider>/<model id>`. */
export const PRICE_LIST_KEY = 'prices:models_dev';

/** The `models.list` runner command. The connection is absent for the CLI's own sign-in. */
export const modelsListCommandSchema = z.object({
  key: z.string().min(1).max(100),
  source: z.enum([
    'anthropic',
    'openrouter',
    'openrouter_anthropic',
    'codex',
    'claude_local',
    'acp_openrouter',
    'acp_anthropic',
    'acp_local',
    // #204: the public price list, stored under PRICE_LIST_KEY.
    'models_dev',
  ]),
  connection: credentialCarrierSchema
    .extend({ kind: connectionKindSchema, baseUrl: z.string().nullable() })
    .nullable(),
});
export type ModelsListCommand = z.infer<typeof modelsListCommandSchema>;

/** What the runner reports: the models, or a one-line error without the key. */
export const modelsListResultSchema = z.object({
  commandId: z.guid(),
  models: z.array(catalogModelSchema).max(MODEL_CATALOG_MAX),
  error: z.string().max(1000).nullable(),
});
export type ModelsListResult = z.infer<typeof modelsListResultSchema>;

export const modelCatalogQuerySchema = z.object({
  runtime: runtimeSchema,
  connectionId: z.guid().nullable().default(null),
});

/** GET /model-catalog: `live` once a provider list arrived, else the built-in list. */
export type ModelCatalogView = {
  runtime: Runtime;
  /** Null when the runtime's ids belong to no known provider (ACP). */
  provider: ModelProvider | null;
  /** The ids in My models (#204), shown before the rest. */
  mine: string[];
  source: 'live' | 'builtin';
  // False when this runtime and connection have no list API.
  refreshable: boolean;
  refreshing: boolean;
  fetchedAt: string | null;
  lastError: string | null;
  models: CatalogModel[];
};

/** The built-in list as catalog entries; '' (runtime default) is left to the picker. */
export const builtinModels = (runtime: Runtime): CatalogModel[] =>
  runtimeCatalog[runtime].models.filter((id) => id).map((id) => catalogModelSchema.parse({ id }));

// Aliases a provider list never names; offered next to the live list.
export const modelAliases: Record<Runtime, string[]> = {
  claude: ['fable', 'opus', 'sonnet', 'haiku'],
  codex: [],
  openrouter: ['openrouter/auto'],
  acp: [],
};

/** The live list with the runtime's aliases on top; the built-in list while there is none. */
export function mergeModels(runtime: Runtime, live: CatalogModel[]): CatalogModel[] {
  if (!live.length) return builtinModels(runtime);
  const aliases = modelAliases[runtime].map((id) => catalogModelSchema.parse({ id }));
  const all = [...aliases, ...live];
  return all.filter((m, i) => all.findIndex((x) => x.id === m.id) === i);
}
