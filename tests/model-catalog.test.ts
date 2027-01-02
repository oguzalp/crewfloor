import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  mergeModels,
  modelCatalogKey,
  modelSource,
  type ModelCatalogView,
  type ModelsListCommand,
} from '../packages/shared/src/index';
import {
  anthropicModels,
  codexModels,
  listModels,
  openrouterModels,
} from '../apps/runner/src/models-list';
import { claudeLocalModels, hostSupportedModels } from '../apps/runner/src/claude-models';
import { openrouterBase } from '../apps/runner/src/config';
import { due, RETRY_AFTER_ERROR_MS } from '../apps/api/src/model-lists';
import {
  catalogNote,
  matchModel,
  missingFromList,
  modelMeta,
} from '../apps/web/components/agents/model-options';

// Deliberately outside redact()'s patterns, so only "never sent back" can make this pass.
const SECRET = 'crewfloor-models-sentinel-5Tq9Zk';
const REF = 'CREWFLOOR_MODELS_TEST_KEY';
beforeAll(() => {
  process.env[REF] = SECRET;
});
afterAll(() => {
  delete process.env[REF];
});

type Call = { url: string; init: RequestInit };
const replies = (...bodies: { status?: number; body: unknown }[]) => {
  const calls: Call[] = [];
  const request = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = bodies[Math.min(calls.length - 1, bodies.length - 1)];
    return new Response(typeof next.body === 'string' ? next.body : JSON.stringify(next.body), {
      status: next.status ?? 200,
    });
  }) as unknown as typeof fetch;
  return { calls, request };
};
const header = (call: Call, name: string) => new Headers(call.init.headers).get(name);
const command = (
  source: ModelsListCommand['source'],
  kind: 'anthropic_key' | 'openrouter_key' = 'anthropic_key',
): ModelsListCommand => ({
  key: 'claude:x',
  source,
  connection: source === 'codex' ? null : { name: 'Test', kind, credentialRef: REF, baseUrl: null },
});

describe('model sources (#103)', () => {
  it('maps each runtime and connection kind to a provider list, or none', () => {
    expect(modelSource('claude', 'anthropic_key')).toBe('anthropic');
    expect(modelSource('claude', 'openrouter_key')).toBe('openrouter_anthropic');
    expect(modelSource('claude', 'claude_local_login')).toBe('claude_local');
    expect(modelSource('claude', null)).toBe('claude_local');
    expect(modelSource('codex', null)).toBe('codex');
    expect(modelSource('codex', 'codex_local_login')).toBe('codex');
    expect(modelSource('openrouter', 'openrouter_key')).toBe('openrouter');
    expect(modelSource('openrouter', null)).toBe('openrouter');
    expect(modelSource('openrouter', 'anthropic_key')).toBeNull();
    expect(modelSource('acp', 'openrouter_key')).toBe('acp_openrouter');
    expect(modelSource('acp', 'anthropic_key')).toBe('acp_anthropic');
    expect(modelSource('acp', null)).toBe('acp_local');
    expect(modelCatalogKey('codex', null)).toBe('codex:local');
  });

  it('shows the built-in list until a live one arrives, then aliases on top', () => {
    expect(mergeModels('claude', []).map((m) => m.id)).toContain('claude-opus-5-5');
    const live = mergeModels('claude', [
      {
        id: 'claude-next-7',
        name: 'Claude Next 7',
        contextLength: null,
        inputPrice: null,
        outputPrice: null,
        isDefault: false,
      },
    ]).map((m) => m.id);
    expect(live).toEqual(['fable', 'opus', 'sonnet', 'haiku', 'claude-next-7']);
    expect(mergeModels('codex', []).map((m) => m.id)).not.toContain('');
  });
});

describe('runner model lists', () => {
  it('reads every Anthropic page with the key in x-api-key only', async () => {
    const { calls, request } = replies(
      {
        body: {
          data: [{ id: 'claude-a', display_name: 'Claude A' }],
          has_more: true,
          last_id: 'claude-a',
        },
      },
      { body: { data: [{ id: 'claude-b' }], has_more: false, last_id: 'claude-b' } },
    );
    const models = await anthropicModels(SECRET, request);
    expect(models.map((m) => [m.id, m.name])).toEqual([
      ['claude-a', 'Claude A'],
      ['claude-b', null],
    ]);
    expect(calls[1].url).toContain('after_id=claude-a');
    expect(header(calls[0], 'x-api-key')).toBe(SECRET);
    expect(calls[0].url).not.toContain(SECRET);
    expect(calls[0].init.redirect).toBe('manual');
  });

  it('converts OpenRouter prices to USD per million and filters Anthropic models for Claude', async () => {
    const body = {
      data: [
        {
          id: 'anthropic/claude-x',
          name: 'Claude X',
          context_length: 200000,
          pricing: { prompt: '0.000003', completion: '0.000015' },
        },
        { id: 'openrouter/auto', name: 'Auto', pricing: { prompt: '-1', completion: '-1' } },
        { id: 'meta/free', context_length: 8192, pricing: { prompt: '0', completion: '0' } },
      ],
    };
    const all = await openrouterModels({ baseUrl: null }, SECRET, false, replies({ body }).request);
    expect(all[0]).toMatchObject({ contextLength: 200000, inputPrice: 3, outputPrice: 15 });
    expect(all[1]).toMatchObject({ inputPrice: null, outputPrice: null });
    expect(modelMeta(all[0])).toBe('200K context · $3 / $15 per M');
    expect(modelMeta(all[2])).toBe('8K context · Free');
    const claude = await openrouterModels(
      { baseUrl: null },
      SECRET,
      true,
      replies({ body }).request,
    );
    expect(claude.map((m) => m.id)).toEqual(['anthropic/claude-x']);
  });

  it('pages Codex model/list and leaves hidden models out', async () => {
    const asked: unknown[] = [];
    let closed = false;
    const pages = [
      {
        data: [{ id: 'a', model: 'gpt-a', displayName: 'GPT A', isDefault: true }],
        nextCursor: 'c1',
      },
      { data: [{ id: 'b', model: 'gpt-b', hidden: true }, { id: 'gpt-c' }], nextCursor: null },
    ];
    const models = await codexModels(() => ({
      initialize: async () => {},
      request: async (_method: string, params: unknown) => {
        asked.push(params);
        return pages[asked.length - 1];
      },
      close: () => {
        closed = true;
      },
    }));
    expect(models.map((m) => [m.id, m.isDefault])).toEqual([
      ['gpt-a', true],
      ['gpt-c', false],
    ]);
    expect(asked[1]).toMatchObject({ cursor: 'c1' });
    expect(closed).toBe(true);
  });

  it('reports a rejected key or bad reply as one line, never the key', async () => {
    const rejected = await listModels(command('anthropic'), {
      request: replies({ status: 401, body: `bad key ${SECRET}` }).request,
    });
    expect(rejected).toEqual({ models: [], error: 'Anthropic rejected the key (HTTP 401)' });
    const odd = await listModels(command('openrouter', 'openrouter_key'), {
      request: replies({ body: { nope: SECRET } }).request,
    });
    expect(odd.error).toContain('OpenRouter sent an unexpected model list');
    expect(JSON.stringify(odd)).not.toContain(SECRET);
    const empty = await listModels(command('anthropic'), {
      request: replies({ body: { data: [], has_more: false } }).request,
    });
    expect(empty.error).toBe('The provider listed no models');
    const codexDown = await listModels(command('codex'), {
      codex: () => ({
        initialize: async () => {
          throw new Error('Codex connection closed');
        },
        request: async () => ({}),
        close: () => {},
      }),
    });
    expect(codexDown).toEqual({ models: [], error: 'Codex connection closed' });
  });

  it('lists the Claude Code sign-in models under their API ids, default marked', async () => {
    const rows = [
      { value: 'default', resolvedModel: 'claude-opus-9', displayName: 'Default', description: '' },
      { value: 'opus', resolvedModel: 'claude-opus-9', displayName: 'Opus', description: '' },
      { value: 'haiku', displayName: 'Haiku', description: '' },
      { value: 'bad id', displayName: 'Bad', description: '' },
    ];
    const models = await claudeLocalModels(async () => rows);
    expect(models.map((m) => [m.id, m.name, m.isDefault])).toEqual([
      ['claude-opus-9', 'Opus', true],
      ['haiku', 'Haiku', false],
    ]);
    const local = { key: 'claude:local', source: 'claude_local' as const, connection: null };
    const listed = await listModels(local, { claude: async () => rows });
    expect(listed.error).toBeNull();
    const down = await listModels(local, {
      claude: async () => {
        throw new Error('Claude Code is not signed in');
      },
    });
    expect(down).toEqual({ models: [], error: 'Claude Code is not signed in' });
  });

  it("asks the host's own Claude Code first and the bundled one when it cannot answer", async () => {
    const row = (value: string) => [{ value, displayName: value, description: '' }];
    const host = await hostSupportedModels(async (exe) => row(exe ? 'newest' : 'bundled'));
    expect(host.map((m) => m.value)).toEqual(['newest']);
    const missing = await hostSupportedModels(async (exe) => {
      if (exe) throw new Error('Claude Code native binary not found');
      return row('bundled');
    });
    expect(missing.map((m) => m.value)).toEqual(['bundled']);
  });

  it('reads the public OpenRouter list without a connection or key', async () => {
    const { calls, request } = replies({ body: { data: [{ id: 'meta/free' }] } });
    const result = await listModels(
      { key: 'openrouter:local', source: 'openrouter', connection: null },
      { request },
    );
    expect(result.models.map((m) => m.id)).toEqual(['meta/free']);
    expect(calls[0].url).toBe('https://openrouter.ai/api/v1/models');
    expect(header(calls[0], 'authorization')).toBeNull();
  });

  it('accepts an OpenRouter base URL with or without /v1', () => {
    expect(openrouterBase(null)).toBe('https://openrouter.ai/api');
    expect(openrouterBase('https://openrouter.ai/api/v1/')).toBe('https://openrouter.ai/api');
    expect(openrouterBase('https://proxy.example/api')).toBe('https://proxy.example/api');
  });

  it("names a provider's models as OpenCode does", async () => {
    const openrouter = await listModels(command('acp_openrouter', 'openrouter_key'), {
      request: replies({ body: { data: [{ id: 'deepseek/v4', pricing: { prompt: '0.000001' } }] } })
        .request,
    });
    expect(openrouter.models).toMatchObject([{ id: 'openrouter/deepseek/v4', inputPrice: 1 }]);
    const anthropic = await listModels(command('acp_anthropic'), {
      request: replies({ body: { data: [{ id: 'claude-x' }], has_more: false } }).request,
    });
    expect(anthropic.models.map((m) => m.id)).toEqual(['anthropic/claude-x']);
  });

  it("asks OpenCode for its own sign-in's models without leaving a service behind", async () => {
    const local = { key: 'acp:local', source: 'acp_local' as const, connection: null };
    const asked: string[][] = [];
    const opencode = (version: string) => async (args: string[]) => {
      asked.push(args);
      return args[0] === '--version'
        ? version
        : 'A notice\nopencode/big-pickle\nopenrouter/a/b:free\n';
    };
    const two = await listModels(local, { opencode: opencode('opencode v2.7.0') });
    expect(two.models.map((m) => m.id)).toEqual(['opencode/big-pickle', 'openrouter/a/b:free']);
    await listModels(local, { opencode: opencode('1.19.6') });
    expect(asked.filter((a) => a[0] === 'models')).toEqual([
      ['models', '--standalone'],
      ['models'],
    ]);
    const missing = await listModels(local, {
      opencode: async () => Promise.reject(Object.assign(new Error('spawn'), { code: 'ENOENT' })),
    });
    expect(missing.error).toMatch(/first run offers to install it/);
  });

  it('drops duplicate ids', async () => {
    const result = await listModels(command('anthropic'), {
      request: replies({ body: { data: [{ id: 'x' }, { id: 'x' }], has_more: false } }).request,
    });
    expect(result.models.map((m) => m.id)).toEqual(['x']);
  });
});

describe('catalog refresh timing', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  const at = (ms: number) => new Date(now - ms);
  it('loads a missing or day-old list, but not right after a failure', () => {
    expect(due(undefined, now)).toBe(true);
    expect(due({ fetchedAt: at(60_000), checkedAt: at(60_000) }, now)).toBe(false);
    expect(due({ fetchedAt: at(25 * 3600_000), checkedAt: at(25 * 3600_000) }, now)).toBe(true);
    expect(due({ fetchedAt: null, checkedAt: at(RETRY_AFTER_ERROR_MS - 1000) }, now)).toBe(false);
    expect(due({ fetchedAt: null, checkedAt: at(RETRY_AFTER_ERROR_MS + 1000) }, now)).toBe(true);
  });
});

describe('model picker', () => {
  const view = (patch: Partial<ModelCatalogView> = {}): ModelCatalogView => ({
    runtime: 'openrouter',
    source: 'live',
    refreshable: true,
    refreshing: false,
    fetchedAt: new Date().toISOString(),
    lastError: null,
    models: mergeModels('openrouter', [
      {
        id: 'anthropic/claude-x',
        name: 'Claude X',
        contextLength: null,
        inputPrice: null,
        outputPrice: null,
        isDefault: false,
      },
    ]),
    ...patch,
  });
  it('matches every search word against the id or the name', () => {
    const m = { id: 'anthropic/claude-sonnet-5', name: 'Anthropic: Claude Sonnet 5' };
    expect(matchModel(m, 'sonnet 5')).toBe(true);
    expect(matchModel(m, 'CLAUDE anthropic/')).toBe(true);
    expect(matchModel(m, 'opus')).toBe(false);
    expect(matchModel(m, '')).toBe(true);
  });
  it('warns, without blocking, when a saved id is not in the live list', () => {
    expect(missingFromList('anthropic/claude-x', view())).toBe(false);
    expect(missingFromList('retired/model', view())).toBe(true);
    expect(missingFromList('retired/model', view({ source: 'builtin' }))).toBe(false);
    expect(missingFromList('', view())).toBe(false);
  });
  it('says where the list came from', () => {
    expect(catalogNote(null)).toBe('Loading models…');
    expect(catalogNote(view({ refreshing: true }))).toBe('Loading models from the provider…');
    expect(catalogNote(view())).toBe('Provider list, updated just now');
    expect(catalogNote(view({ lastError: 'OpenRouter answered HTTP 500' }))).toBe(
      'Provider list, updated just now. Last refresh failed: OpenRouter answered HTTP 500',
    );
    expect(catalogNote(view({ source: 'builtin', fetchedAt: null, refreshable: false }))).toBe(
      'Built-in list: this sign-in has no model list to load.',
    );
    expect(catalogNote(view({ source: 'builtin', fetchedAt: null }))).toBe(
      'Showing the built-in list.',
    );
  });
});
