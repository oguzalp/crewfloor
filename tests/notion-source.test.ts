/**
 * Notion adapter against REST fixtures; no live Notion calls.
 * The fixtures in tests/fixtures/notion/ are SYNTHETIC and UNRECORDED (each carries a `_synthetic`
 * note): hand-written on 2026-12-06 from the Notion API reference and request-limit docs, with
 * neutral names and ids. Still to be confirmed by a scrubbed recording with
 * `curl -H "Authorization: Bearer $NOTION_API_TOKEN" -H "Notion-Version: 2022-06-28" ...`.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { notionTaskSource } from '../apps/runner/src/notion';
import { redact } from '../packages/shared/src/index';

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/notion/${name}.json`, import.meta.url), 'utf8'));
const TOKEN = 'ntn_0123456789abcdef0123456789abcdef0123';
const DATE = 'Sun, 06 Dec 2026 13:32:06 GMT';
const DB = 'a8aec43384f447ed84390e8e42c2e089';
const PAGE = 'b55c9c91-384d-452b-81db-d1ef79372b75';
const config = {
  databaseId: DB,
  filterProperty: 'Owner',
  filterValue: 'Agents',
  statusMap: { 'In review': 'review', Done: 'done' },
};

type Reply = { status?: number; headers?: Record<string, string>; body?: unknown } | Error;
type Call = { route: string; url: URL; body: any };
type Route = Reply | ((call: Call) => Reply);
let unmatched: string[] = [];
afterEach(() => {
  // A request that no fixture covers fails the test, even if the adapter swallowed it.
  expect(unmatched).toEqual([]);
  unmatched = [];
});

/** A route table `METHOD /path` (after /v1) → reply; every call is logged. */
function fake(routes: Record<string, Route>, sourceConfig: unknown = config) {
  const calls: Call[] = [];
  const waits: number[] = [];
  const request = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    expect(url.origin).toBe('https://api.notion.com');
    expect(headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(headers.get('notion-version')).toBe('2022-06-28');
    const route = `${init?.method} ${url.pathname.replace('/v1', '')}`;
    const call = { route, url, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const handler = routes[route];
    if (!handler) {
      unmatched.push(route);
      throw new Error(`No fixture for ${route}`);
    }
    const reply = typeof handler === 'function' ? handler(call) : handler;
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply.body ?? null), {
      status: reply.status ?? 200,
      headers: { date: DATE, ...reply.headers },
    });
  }) as typeof fetch;
  const wait = async (ms: number) => waits.push(ms);
  return { calls, waits, source: notionTaskSource(sourceConfig, TOKEN, request, wait) };
}

const QUERY = `POST /databases/${DB}/query`;
const BLOCKS = (id: string) => `GET /blocks/${id}/children`;
const PAGE_ROUTE = `GET /pages/${PAGE}`;
const pageWith = (status: string) => {
  const page = fixture('query-first').results[0];
  page.properties.Status.status.name = status;
  return { body: page };
};

describe('Notion list', () => {
  it('pages the database by cursor, filters on the runner and imports the body as Markdown', async () => {
    const { source, calls } = fake({
      [QUERY]: ({ body }) => ({ body: fixture(body.start_cursor ? 'query-last' : 'query-first') }),
      [BLOCKS(PAGE)]: { body: fixture('blocks') },
      [BLOCKS('7d2a1f40-5b3c-4e8a-b6d9-1c2e3f4a5b6c')]: { body: { results: [] } },
    });
    const first = await source.list(null);
    expect(first.done).toBe(false);
    expect(calls[0].body).toEqual({ page_size: 100 });
    // The Owner = Oguz page is filtered out.
    expect(first.tasks).toEqual([
      {
        externalId: PAGE,
        url: 'https://www.notion.so/Write-the-release-notes-b55c9c91384d452b81dbd1ef79372b75',
        title: 'Write the release notes',
        status: 'review',
        description: [
          '## Goal',
          '',
          'Summarise the [changelog](https://example.com/changelog)',
          '',
          '- Highlights',
          '- Fixes',
          '',
          '1. Draft',
          '2. Publish',
          '',
          '- [x] Gather commits',
          '',
          '```bash',
          'git log --oneline',
          '```',
        ].join('\n'),
      },
    ]);
    const last = await source.list(first.cursor);
    expect(calls.find((c) => c.body?.start_cursor)?.body.start_cursor).toBe('cursor-2');
    expect(last.done).toBe(true);
    expect(last.tasks).toMatchObject([{ title: 'Fix the login copy', status: 'done' }]);
    // The next pass reads pages edited since the pass start minus 60 s.
    const since = JSON.parse(last.cursor).since;
    expect(since).toBe('2026-12-06T13:31:06.000Z');
  });

  it('re-reads only pages edited since the last pass', async () => {
    const { source, calls } = fake({
      [QUERY]: { body: { results: [], has_more: false, next_cursor: null } },
    });
    const cursor = JSON.stringify({
      since: '2026-12-06T13:31:06.000Z',
      start: null,
      passStart: null,
    });
    const result = await source.list(cursor);
    expect(calls[0].body.filter).toEqual({
      timestamp: 'last_edited_time',
      last_edited_time: { on_or_after: '2026-12-06T13:31:06.000Z' },
    });
    expect(result.done).toBe(true);
  });

  it('starts a new pass on an unreadable cursor', async () => {
    const { source, calls } = fake({
      [QUERY]: { body: { results: [], has_more: false, next_cursor: null } },
    });
    await source.list('not json');
    expect(calls[0].body).toEqual({ page_size: 100 });
  });
});

describe('Notion get and status', () => {
  it('reads a page and returns null for a missing or archived one', async () => {
    const found = fake({
      [PAGE_ROUTE]: pageWith('Done'),
      [BLOCKS(PAGE)]: { body: { results: [] } },
    });
    expect(await found.source.get(PAGE)).toMatchObject({ status: 'done', description: '' });
    expect(await fake({ [PAGE_ROUTE]: { status: 404, body: {} } }).source.get(PAGE)).toBeNull();
    const archived = { ...fixture('query-first').results[0], archived: true };
    expect(await fake({ [PAGE_ROUTE]: { body: archived } }).source.get(PAGE)).toBeNull();
  });

  it('sets the mapped option on a Status property and leaves a matching page alone', async () => {
    const { source, calls } = fake({
      [PAGE_ROUTE]: pageWith('In review'),
      [`PATCH /pages/${PAGE}`]: { body: {} },
    });
    await source.updateStatus(PAGE, 'done');
    expect(calls.at(-1)).toMatchObject({
      route: `PATCH /pages/${PAGE}`,
      body: { properties: { Status: { status: { name: 'Done' } } } },
    });
    const n = calls.length;
    await source.updateStatus(PAGE, 'review');
    expect(calls.length).toBe(n + 1); // only the GET
  });

  it('uses the select shape for a Select property and skips an unmapped target', async () => {
    const select = fixture('query-first').results[0];
    select.properties.Status = { type: 'select', select: { name: 'In review' } };
    const { source, calls } = fake({
      [PAGE_ROUTE]: { body: select },
      [`PATCH /pages/${PAGE}`]: { body: {} },
    });
    await source.updateStatus(PAGE, 'done');
    expect(calls.at(-1).body.properties.Status).toEqual({ select: { name: 'Done' } });
    const n = calls.length;
    await source.updateStatus(PAGE, 'blocked');
    expect(calls.length).toBe(n + 1);
  });

  it('names a Status property that is not a Status or Select', async () => {
    const { source } = fake(
      { [PAGE_ROUTE]: pageWith('Done') },
      { ...config, statusProperty: 'Name' },
    );
    await expect(source.updateStatus(PAGE, 'review')).rejects.toThrow(
      'Notion property "Name" is not a Status or Select',
    );
  });
});

describe('Notion updateFields (#94)', () => {
  it('writes the title to the title property and reports a description or labels it cannot take', async () => {
    const { source, calls } = fake({
      [PAGE_ROUTE]: pageWith('Done'),
      [`PATCH /pages/${PAGE}`]: { body: {} },
    });
    await source.updateFields(PAGE, { title: 'Renamed', addLabels: [], removeLabels: [] });
    expect(calls.at(-1)).toMatchObject({
      body: { properties: { Name: { title: [{ type: 'text', text: { content: 'Renamed' } }] } } },
    });
    await expect(
      source.updateFields(PAGE, { description: 'x', addLabels: ['a'], removeLabels: [] }),
    ).rejects.toThrow('Notion takes only the title; the description and labels stay on the board');
  });
});

describe('Notion comments', () => {
  const COMMENTS = 'GET /comments';
  it('posts once per key and skips when the ref line is already there', async () => {
    let posted: any;
    const { source } = fake({
      [COMMENTS]: () => ({ body: { results: [], has_more: false, next_cursor: null } }),
      'POST /comments': ({ body }) => ((posted = body), { body: fixture('comment-created') }),
    });
    await source.comment(PAGE, '**Done**: see [PR](https://example.com/pr/1)', 'run-1');
    expect(posted.parent).toEqual({ page_id: PAGE });
    const text = posted.rich_text.map((t: any) => t.text.content).join('');
    expect(text).toMatch(
      /^Done: see PR \(https:\/\/example.com\/pr\/1\)\n\nCrewfloor ref [0-9a-f]{12}$/,
    );

    // A second call finds the line and posts nothing.
    const line = text.split('\n').at(-1);
    const again = fake({
      [COMMENTS]: { body: { results: [{ rich_text: [{ plain_text: line }] }], has_more: false } },
    });
    await again.source.comment(PAGE, 'Done', 'run-1');
    expect(again.calls.map((c) => c.route)).toEqual(['GET /comments']);
  });

  it('splits long text into rich text objects of at most 2000 characters', async () => {
    let posted: any;
    const { source } = fake({
      [COMMENTS]: { body: fixture('comments-page') },
      'POST /comments': ({ body }) => ((posted = body), { body: {} }),
    });
    await source.comment(PAGE, 'x'.repeat(4500), 'run-2');
    const sizes = posted.rich_text.map((t: any) => t.text.content.length);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(2000);
    expect(sizes.length).toBe(3);
  });

  it('scans the next page of comments for the marker', async () => {
    const calls: string[] = [];
    const { source } = fake({
      [COMMENTS]: ({ url }) => {
        calls.push(url.searchParams.get('start_cursor') ?? '');
        return url.searchParams.get('start_cursor')
          ? { body: fixture('comments-page') }
          : { body: { results: [], has_more: true, next_cursor: 'c2' } };
      },
      'POST /comments': { body: {} },
    });
    await source.link(PAGE, 'https://example.com/pr/1', 'PR', 'run-3');
    expect(calls).toEqual(['', 'c2']);
  });
});

describe('Notion errors', () => {
  const failure = async (reply: Reply) => {
    const { source } = fake({ [QUERY]: reply });
    return source.list(null).then(
      () => 'ok',
      (e: Error) => e.message,
    );
  };

  it('waits a short Retry-After and retries, then lists', async () => {
    let n = 0;
    const { source, waits } = fake({
      [QUERY]: () =>
        ++n === 1
          ? { status: 429, headers: { 'retry-after': '2' }, body: fixture('rate-limited') }
          : { body: { results: [], has_more: false, next_cursor: null } },
    });
    expect((await source.list(null)).done).toBe(true);
    expect(waits).toEqual([2000]);
  });

  it('fails a long Retry-After with the time to retry, and gives up after three attempts', async () => {
    const long = await failure({
      status: 429,
      headers: { 'retry-after': '45' },
      body: fixture('rate-limited'),
    });
    expect(long).toMatch(/^Notion rate limit reached; retry after 20\d\d-/);
    const { source, waits } = fake({
      [QUERY]: { status: 529, headers: { 'retry-after': '1' }, body: {} },
    });
    await expect(source.list(null)).rejects.toThrow('Notion rate limit reached');
    expect(waits).toEqual([1000, 1000]);
  });

  it('turns HTTP, JSON and network failures into one token-free line', async () => {
    expect(await failure({ status: 401, body: {} })).toBe('Notion rejected the integration token');
    expect(await failure({ status: 403, body: {} })).toContain('capabilities');
    expect(await failure({ status: 404, body: {} })).toContain('share the database');
    expect(await failure({ status: 400, body: fixture('error-400') })).toBe(
      'Notion 400 for list pages: Could not find property with name or id: Owner',
    );
    expect(await failure({ body: { results: 'x' } })).toContain(
      'Notion sent an unexpected list pages reply',
    );
    expect(await failure(new Error(`boom ${TOKEN}`))).toContain('Notion request list pages failed');
    expect(
      await failure(new DOMException('The operation was aborted due to timeout', 'TimeoutError')),
    ).toBe('Notion did not answer list pages within 30 s');
  });

  it('refuses a missing token and a bad config before any request', () => {
    expect(() => notionTaskSource(config, undefined)).toThrow(
      'Notion integration token is missing',
    );
    expect(() => notionTaskSource({ ...config, databaseId: 'board' }, TOKEN)).toThrow(
      'Use the Notion database id',
    );
    expect(() => notionTaskSource({ ...config, filterValue: null }, TOKEN)).toThrow(
      'Set both the filter property and its value',
    );
    expect(() => notionTaskSource({ ...config, statusMap: { Done: 'finished' } }, TOKEN)).toThrow();
  });

  it('accepts a dashed database id and redacts a Notion token', () => {
    expect(() =>
      notionTaskSource({ databaseId: 'a8aec433-84f4-47ed-8439-0e8e42c2e089' }, TOKEN),
    ).not.toThrow();
    expect(redact(`echo ${TOKEN} end`)).toBe('echo [REDACTED] end');
    expect(redact('legacy secret_0123456789abcdef0123456789abcdef0123 end')).toBe(
      'legacy [REDACTED] end',
    );
  });
});

// Synthetic comment pages (not recorded), shaped like GET /comments?block_id=.
describe('Notion listComments', () => {
  const PAGE_ID = '7d2a1f40-5b3c-4e8a-b6d9-1c2e3f4a5b6c';
  const at = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString();
  const notionComment = (n: number, text: string, extra: Record<string, unknown> = {}) => ({
    object: 'comment',
    id: `c-${n}`,
    created_time: at(n),
    last_edited_time: at(n),
    created_by: { object: 'user', id: 'u-1' },
    rich_text: [{ plain_text: text }],
    ...extra,
  });

  it('pages with start_cursor, marks its own by the ref line and keeps edit times', async () => {
    const { source, calls } = fake({
      'GET /comments': ({ url }) =>
        url.searchParams.get('start_cursor')
          ? {
              body: {
                results: [
                  notionComment(2, 'Looks good', {
                    last_edited_time: at(7),
                    display_name: { type: 'user', resolved_name: 'Ada' },
                  }),
                ],
                has_more: false,
                next_cursor: null,
              },
            }
          : {
              body: {
                results: [notionComment(1, 'Run done\n\nCrewfloor ref 0123456789ab')],
                has_more: true,
                next_cursor: 'cur-1',
              },
            },
    });
    const thread = await source.listComments(PAGE_ID);
    expect(calls[0].url.searchParams.get('block_id')).toBe(PAGE_ID);
    expect(thread.truncated).toBe(false);
    expect(thread.comments.map((c) => [c.body, c.origin, c.author, c.updatedAt])).toEqual([
      ['Run done', 'crewfloor', 'Notion user', at(1)],
      ['Looks good', 'tracker', 'Ada', at(7)],
    ]);
  });

  it('stops at 10 pages and keeps the newest 100, flagged as truncated', async () => {
    let n = 0;
    const { source, calls } = fake({
      'GET /comments': () => ({
        body: {
          results: Array.from({ length: 100 }, () => notionComment(++n, `C${n}`)),
          has_more: true,
          next_cursor: `cur-${n}`,
        },
      }),
    });
    const thread = await source.listComments(PAGE_ID);
    expect(calls).toHaveLength(10);
    expect(thread).toMatchObject({ truncated: true });
    expect(thread.comments).toHaveLength(100);
    expect(thread.comments[0].body).toBe('C901');
  });
});
