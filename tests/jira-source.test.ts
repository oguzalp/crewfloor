/**
 * Jira adapter against REST fixtures; no live Jira calls.
 * The fixtures in tests/fixtures/jira/ are SYNTHETIC and UNRECORDED (each carries a `_synthetic`
 * note): hand-written on 2026-12-06 from the Jira Cloud REST v3 OpenAPI spec and the rate-limit
 * docs, with neutral names and ids. Still to be confirmed by a scrubbed recording with
 * `curl -u "$JIRA_EMAIL:$JIRA_API_TOKEN" https://<site>/rest/api/3/...`: that comment properties
 * set on create come back from `POST /comment/list?expand=properties`, and the 429 body.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { markdownToAdf } from '../apps/runner/src/adf';
import { jiraTaskSource } from '../apps/runner/src/jira';
import { syncTaskSource } from '../apps/runner/src/task-sources';
import { redact } from '../packages/shared/src/index';

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/jira/${name}.json`, import.meta.url), 'utf8'));
const TOKEN = 'ATATT3xFfGF0FAKEtoken0123456789abcdefABCDEF=0A1B2C3D';
const AUTH = `Basic ${Buffer.from(`dev@example.com:${TOKEN}`).toString('base64')}`;
const DATE = 'Sun, 06 Dec 2026 13:32:06 GMT';
const config = {
  site: 'example.atlassian.net',
  email: 'dev@example.com',
  projectKey: 'ENG',
  labels: ['agent'],
  statusMap: { 'In Review': 'review' },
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

/** A route table `METHOD /path` → reply; every call is logged. `waits` records each back-off. */
function fake(routes: Record<string, Route>, sourceConfig: unknown = config) {
  const calls: Call[] = [];
  const waits: number[] = [];
  const request = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    expect(url.origin).toBe('https://example.atlassian.net');
    expect(new Headers(init?.headers).get('authorization')).toBe(AUTH);
    const route = `${init?.method} ${url.pathname}`;
    const call = { route, url, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    const handler = routes[route];
    if (!handler) {
      unmatched.push(route);
      throw new Error(`No fixture for ${route}`);
    }
    const reply = typeof handler === 'function' ? handler(call) : handler;
    if (reply instanceof Error) throw reply;
    const text = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body ?? null);
    return new Response(reply.status === 204 ? null : text, {
      status: reply.status ?? 200,
      headers: { date: DATE, ...reply.headers },
    });
  }) as typeof fetch;
  const wait = async (ms: number) => waits.push(ms);
  return { calls, waits, source: jiraTaskSource(sourceConfig, TOKEN, request, wait) };
}

const SEARCH = 'GET /rest/api/3/search/jql';
const statusReply = (name: string, key: string) => ({
  body: { key: 'ENG-1', fields: { status: { name, statusCategory: { key } } } },
});

describe('Jira list', () => {
  it('pages open issues of the project with nextPageToken, then re-reads by updated time', async () => {
    const { source, calls } = fake({
      [SEARCH]: ({ url }) => ({
        body: fixture(url.searchParams.get('nextPageToken') ? 'search-last' : 'search-first'),
      }),
    });
    const first = await source.list(null);
    expect(first.done).toBe(false);
    expect(calls[0].url.searchParams.get('jql')).toBe(
      'project = "ENG" AND labels = "agent" AND statusCategory != Done ORDER BY created ASC',
    );
    expect(calls[0].url.searchParams.get('maxResults')).toBe('100');
    expect(first.tasks).toEqual([
      {
        externalId: '10001',
        key: 'ENG-1',
        url: 'https://example.atlassian.net/browse/ENG-1',
        title: 'Synthetic issue 1',
        description:
          '## Goal\nSee [the spec](https://example.com/spec)\n@Someone\n- one\n- two\n```sh\npnpm test\n```',
        status: 'new',
        blockedBy: ['10002'],
      },
      expect.objectContaining({ externalId: '10002', status: 'review', description: '' }),
    ]);

    const last = await source.list(first.cursor);
    expect(calls[1].url.searchParams.get('nextPageToken')).toBe('Ch0jU3RyaW5nJlJVNUgmY3JlYXRlZA==');
    // The same query on every page of a pass.
    expect(calls[1].url.searchParams.get('jql')).toBe(calls[0].url.searchParams.get('jql'));
    expect(last.done).toBe(true);
    expect(last.tasks.map((t) => [t.title, t.status])).toEqual([
      ['ENG-3', 'in_progress'],
      ['Synthetic issue 4', 'done'],
    ]);
    // Next pass: all statuses since the pass start (response Date) minus 60 s, as a relative window.
    expect(JSON.parse(last.cursor!)).toMatchObject({ since: '2026-12-06T13:31:06.000Z' });
    vi.useFakeTimers({ now: new Date('2026-12-06T13:41:06Z') });
    await source.list(last.cursor);
    vi.useRealTimers();
    expect(calls[2].url.searchParams.get('jql')).toBe(
      'project = "ENG" AND labels = "agent" AND updated >= "-11m" ORDER BY created ASC',
    );
    expect(calls[2].url.searchParams.has('nextPageToken')).toBe(false);
  });

  it('filters by status names and keeps done issues visible; quotes values', async () => {
    const { source, calls } = fake(
      { [SEARCH]: { body: fixture('search-last') } },
      { ...config, labels: [], statuses: ['Selected "for" dev', 'In Progress'] },
    );
    await source.list(null);
    expect(calls[0].url.searchParams.get('jql')).toBe(
      'project = "ENG" AND (status in ("Selected \\"for\\" dev", "In Progress") OR statusCategory = Done) AND statusCategory != Done ORDER BY created ASC',
    );
  });

  it('re-reads every status on a later pass and marks issues outside the list update-only', async () => {
    const { source, calls } = fake(
      { [SEARCH]: { body: fixture('search-last') } },
      { ...config, labels: [], statuses: ['To Do'] },
    );
    const first = await source.list(null);
    const later = await source.list(first.cursor);
    expect(calls[1].url.searchParams.get('jql')).not.toContain('status in');
    // "Doing" left the list; "Won't do" is done, which stays visible.
    expect(later.tasks.map((x) => x.updateOnly ?? false)).toEqual([true, false]);
  });

  it('#219: marks unmapped in-progress statuses as inferred once the mapping names one', async () => {
    const page = fixture('search-last');
    const issue = page.issues[0];
    page.issues = ['Building', 'Testing'].map((name) => ({
      ...issue,
      fields: { ...issue.fields, status: { name, statusCategory: { key: 'indeterminate' } } },
    }));
    const inferred = async (statusMap: object) =>
      (
        await fake({ [SEARCH]: { body: page } }, { ...config, statusMap }).source.list(null)
      ).tasks.map((x) => [x.status, x.statusInferred ?? false]);
    expect(await inferred({ Building: 'in_progress' })).toEqual([
      ['in_progress', false],
      ['in_progress', true],
    ]);
    expect(await inferred({})).toEqual([
      ['in_progress', false],
      ['in_progress', false],
    ]);
  });

  it('starts a new pass from an unreadable cursor', async () => {
    const { source, calls } = fake({ [SEARCH]: { body: fixture('search-last') } });
    await source.list('{"broken"');
    expect(calls[0].url.searchParams.get('jql')).toContain('statusCategory != Done');
  });

  it('get maps the issue and returns null on 404', async () => {
    const [issue] = fixture('search-first').issues;
    const { source, calls } = fake({
      'GET /rest/api/3/issue/10001': { body: issue },
      'GET /rest/api/3/issue/99999': {
        status: 404,
        body: { errorMessages: ['Issue does not exist'] },
      },
    });
    expect(await source.get('10001')).toMatchObject({ externalId: '10001', status: 'new' });
    expect(calls[0].url.searchParams.get('fields')).toBe('summary,description,status,issuelinks');
    expect(await source.get('99999')).toBeNull();
  });
});

describe('Jira updateStatus', () => {
  const transitions = 'GET /rest/api/3/issue/10001/transitions';
  const transition = 'POST /rest/api/3/issue/10001/transitions';

  it('moves by status category and by the mapping table', async () => {
    const posted: unknown[] = [];
    const { source } = fake({
      'GET /rest/api/3/issue/10001': statusReply('To Do', 'new'),
      [transitions]: { body: fixture('transitions') },
      [transition]: ({ body }) => (posted.push(body), { status: 204 }),
    });
    await source.updateStatus('10001', 'done');
    // in_progress skips "In Review", which the table maps to review.
    await source.updateStatus('10001', 'in_progress');
    await source.updateStatus('10001', 'review');
    expect(posted).toEqual([
      { transition: { id: '41' } },
      { transition: { id: '21' } },
      { transition: { id: '31' } },
    ]);
  });

  it('does nothing when the status already maps, or an unmapped one shares the category', async () => {
    const { source, calls } = fake({
      'GET /rest/api/3/issue/10001': statusReply('Doing', 'indeterminate'),
    });
    await source.updateStatus('10001', 'in_progress');
    await source.updateStatus('10001', 'blocked');
    expect(calls.map((x) => x.route)).toEqual([
      'GET /rest/api/3/issue/10001',
      'GET /rest/api/3/issue/10001',
    ]);
  });

  it('names a missing transition, a missing issue and a refused transition', async () => {
    const { source } = fake({
      'GET /rest/api/3/issue/10001': statusReply('Done', 'done'),
      'GET /rest/api/3/issue/404': { status: 404, body: {} },
      [transitions]: { body: { transitions: [] } },
    });
    await expect(source.updateStatus('10001', 'review')).rejects.toThrow(
      'Jira issue ENG-1 has no transition to "In Review"',
    );
    await expect(source.updateStatus('10001', 'new')).rejects.toThrow(
      'Jira issue ENG-1 has no transition to To Do',
    );
    await expect(source.updateStatus('404', 'done')).rejects.toThrow(
      'Jira issue 404 was not found',
    );
    const refused = fake({
      'GET /rest/api/3/issue/10001': statusReply('To Do', 'new'),
      [transitions]: { body: fixture('transitions') },
      [transition]: { status: 400, body: fixture('transition-400') },
    });
    await expect(refused.source.updateStatus('10001', 'done')).rejects.toThrow(
      'Jira 400 for transition: Resolution is required.',
    );
  });
});

describe('Jira updateFields (#94)', () => {
  it('edits summary, ADF description and labels in one PUT and keeps the filter label', async () => {
    const edits: any[] = [];
    const { source } = fake({
      'PUT /rest/api/3/issue/10001': ({ body }) => (edits.push(body), { status: 204 }),
    });
    await source.updateFields('10001', {
      title: 'New summary',
      description: 'Hello **there**',
      addLabels: ['manual'],
      removeLabels: ['agent', 'old'],
    });
    expect(edits).toHaveLength(1);
    expect(edits[0].fields.summary).toBe('New summary');
    expect(edits[0].fields.description).toMatchObject({ type: 'doc', version: 1 });
    expect(edits[0].update).toEqual({ labels: [{ add: 'manual' }, { remove: 'old' }] });
  });

  it('calls nothing for an empty change and names a missing issue', async () => {
    const { source, calls } = fake({
      'PUT /rest/api/3/issue/404': { status: 404, body: { errorMessages: ['gone'] } },
    });
    await source.updateFields('10001', { addLabels: [], removeLabels: ['agent'] });
    expect(calls).toEqual([]);
    await expect(
      source.updateFields('404', { title: 'x', addLabels: [], removeLabels: [] }),
    ).rejects.toThrow('was not found');
  });
});

describe('Jira comment', () => {
  const COMMENTS = 'GET /rest/api/3/issue/10001/comment';
  const PROPERTIES = 'POST /rest/api/3/comment/list';
  const ADD = 'POST /rest/api/3/issue/10001/comment';
  const REMOTE_LINK = 'POST /rest/api/3/issue/10001/remotelink';

  it('posts ADF with the key as a comment property when no comment has it', async () => {
    const created: any[] = [];
    const { source, calls } = fake({
      [COMMENTS]: { body: fixture('comments-page') },
      [PROPERTIES]: { body: fixture('comment-list-properties') },
      [ADD]: ({ body }) => (created.push(body), { status: 201, body: fixture('comment-created') }),
    });
    await source.comment(
      '10001',
      '**Crewfloor run completed** by Dev\n\n- [PR](https://x.y/1)',
      'run:1:result',
    );
    expect(calls[0].url.searchParams.get('orderBy')).toBe('-created');
    expect(calls[1].url.searchParams.get('expand')).toBe('properties');
    expect(calls[1].body).toEqual({ ids: [20002, 20001] });
    expect(created).toEqual([
      {
        body: {
          version: 1,
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'Crewfloor run completed', marks: [{ type: 'strong' }] },
                { type: 'text', text: ' by Dev' },
              ],
            },
            {
              type: 'bulletList',
              content: [
                {
                  type: 'listItem',
                  content: [
                    {
                      type: 'paragraph',
                      content: [
                        {
                          type: 'text',
                          text: 'PR',
                          marks: [{ type: 'link', attrs: { href: 'https://x.y/1' } }],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
        properties: [{ key: 'crewfloor', value: { key: 'run:1:result' } }],
      },
    ]);
  });

  it('does not post again after a lost reply', async () => {
    const stored: string[] = [];
    const { source, calls } = fake({
      [COMMENTS]: () => ({
        body: {
          startAt: 0,
          total: stored.length,
          comments: stored.map((_, i) => ({ id: String(30000 + i) })),
        },
      }),
      [PROPERTIES]: () => ({
        body: {
          values: stored.map((key) => ({ properties: [{ key: 'crewfloor', value: { key } }] })),
        },
      }),
      // Jira stores the comment, but the reply never reaches the runner.
      [ADD]: ({ body }) => (stored.push(body.properties[0].value.key), new Error('socket hang up')),
    });
    await expect(source.comment('10001', 'Done', 'k')).rejects.toThrow('socket hang up');
    await source.comment('10001', 'Done', 'k');
    expect(calls.filter((x) => x.route === ADD)).toHaveLength(1);
  });

  it('skips the property lookup on an issue without comments', async () => {
    const { source, calls } = fake({
      [COMMENTS]: { body: fixture('comments-empty') },
      [ADD]: { status: 201, body: fixture('comment-created') },
    });
    await source.comment('10001', 'Done', 'k');
    expect(calls.map((x) => x.route)).toEqual([COMMENTS, ADD]);
  });

  it('adds a remote link keyed by its URL', async () => {
    const url = 'https://github.com/o/r/pull/1';
    const sent: unknown[] = [];
    const { source, calls } = fake({
      [REMOTE_LINK]: ({ body }) => (sent.push(body), { status: 201, body: { id: 1 } }),
    });
    await source.link('10001', url, 'Pull request #1', 'k');
    expect(sent).toEqual([{ globalId: url, object: { url, title: 'Pull request #1' } }]);
    expect(calls).toHaveLength(1);
  });
});

describe('Jira rate limits and failures', () => {
  it('waits Retry-After on a 429 and retries the same request', async () => {
    let attempts = 0;
    const { source, waits } = fake({
      [SEARCH]: () =>
        ++attempts < 3
          ? { status: 429, headers: { 'retry-after': '2', 'ratelimit-reason': 'jira-burst-based' } }
          : { body: fixture('search-last') },
    });
    const page = await source.list(null);
    expect(page.tasks).toHaveLength(2);
    expect(waits).toEqual([2000, 2000]);
  });

  it('gives up after three attempts, or at once on a long wait, with the reset time', async () => {
    const limited = {
      status: 429,
      headers: { 'retry-after': '1', 'x-ratelimit-reset': '2026-12-06T14:00:00Z' },
    };
    const busy = fake({ [SEARCH]: limited });
    await expect(busy.source.list(null)).rejects.toThrow(
      'Jira rate limit reached; retry after 2026-12-06T14:00:00.000Z',
    );
    expect(busy.calls).toHaveLength(3);
    const hourly = fake({ [SEARCH]: { status: 429, headers: { 'retry-after': '1800' } } });
    await expect(hourly.source.list(null)).rejects.toThrow(
      /^Jira rate limit reached; retry after \d{4}-/,
    );
    expect(hourly.calls).toHaveLength(1);
    expect(hourly.waits).toEqual([]);
  });

  const failure = async (reply: Reply) => {
    const { source } = fake({ [SEARCH]: reply });
    const error = await source.list(null).then(
      () => null,
      (e: Error) => e.message,
    );
    expect(error).not.toContain(TOKEN);
    expect(error).not.toContain('\n');
    return error;
  };

  it('names each cause in one line without the token', async () => {
    expect(await failure({ status: 401, body: '' })).toBe('Jira rejected the email or API token');
    expect(await failure({ status: 403, body: {} })).toBe(
      "Jira refused search: check the account's access to ENG",
    );
    expect(await failure({ status: 404, body: {} })).toMatch(/^Jira returned 404 for search: /);
    expect(await failure({ status: 400, body: fixture('error-400') })).toBe(
      "Jira 400 for search: The value 'NOPE' does not exist for the field 'project'.",
    );
    expect(await failure({ status: 502, body: '<html>\n</html>' })).toBe(
      'Jira 502 for search: <html> </html>',
    );
    expect(await failure({ body: '<html>' })).toBe('Jira sent invalid JSON for search');
    expect(await failure({ body: { issues: [{ id: 'x' }] } })).toMatch(
      /^Jira sent an unexpected search reply: issues\.0\.id /,
    );
    expect(
      await failure(new DOMException('The operation was aborted due to timeout', 'TimeoutError')),
    ).toBe('Jira did not answer search within 30 s');
  });

  it('refuses a missing token and a bad config before any request', () => {
    expect(() => jiraTaskSource(config, undefined)).toThrow('Jira API token is missing');
    expect(() => jiraTaskSource({ ...config, site: 'evil.example.com' }, TOKEN)).toThrow(
      'Use a Jira site such as acme.atlassian.net',
    );
    expect(() => jiraTaskSource({ ...config, projectKey: 'eng' }, TOKEN)).toThrow(
      'Use a Jira project key',
    );
    expect(() => jiraTaskSource({ ...config, statusMap: { Done: 'finished' } }, TOKEN)).toThrow();
  });

  it('redacts an Atlassian token and a Basic header that a tracker echoes back', () => {
    expect(redact(`echo ${TOKEN} end`)).toBe('echo [REDACTED] end');
    expect(redact(`auth ${AUTH} end`)).toBe('auth [REDACTED] end');
  });

  it('reports an unset env var through the real factory without calling Jira', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const failures: string[] = [];
    await syncTaskSource(
      {
        sourceId: randomUUID(),
        kind: 'jira',
        config,
        connection: { name: 'Jira', credentialRef: 'CREWFLOOR_TEST_UNSET_JIRA_API_TOKEN' },
        cursor: null,
        outbox: [],
      },
      async () => {
        throw new Error('unexpected page');
      },
      async (_id, error) => failures.push(error),
      async () => {
        throw new Error('unexpected comments');
      },
    );
    expect(failures).toEqual(['Connection "Jira" is not configured on this host']);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('Markdown to ADF', () => {
  it('converts headings, ordered lists, code blocks, inline code and bare links', () => {
    const doc = markdownToAdf(
      '# Result\nline one\nline `two` https://e.x/a\n1. first\n2. second\n\n```ts\nconst a = 1;\n```\n```\n```',
    );
    expect(doc.content).toEqual([
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Result' }] },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'line one' },
          { type: 'hardBreak' },
          { type: 'text', text: 'line ' },
          { type: 'text', text: 'two', marks: [{ type: 'code' }] },
          { type: 'text', text: ' ' },
          {
            type: 'text',
            text: 'https://e.x/a',
            marks: [{ type: 'link', attrs: { href: 'https://e.x/a' } }],
          },
        ],
      },
      {
        type: 'orderedList',
        content: ['first', 'second'].map((text) => ({
          type: 'listItem',
          content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
        })),
      },
      {
        type: 'codeBlock',
        attrs: { language: 'ts' },
        content: [{ type: 'text', text: 'const a = 1;' }],
      },
      // An empty text node is invalid ADF.
      { type: 'codeBlock', attrs: {}, content: [] },
    ]);
  });
});

// Synthetic comment pages (not recorded), shaped like GET /issue/{id}/comment with ADF bodies.
describe('Jira listComments', () => {
  const COMMENTS = 'GET /rest/api/3/issue/10001/comment';
  const PROPERTIES = 'POST /rest/api/3/comment/list';
  const at = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString();
  const jiraComment = (n: number) => ({
    id: String(30000 + n),
    author: { displayName: 'Ada' },
    body: markdownToAdf(`Comment **${n}**`),
    created: at(n).replace('Z', '+0000'),
    updated: at(n + 1).replace('Z', '+0000'),
  });

  it('reads newest first, pages a capped reply up to 100 and marks its own by property', async () => {
    const { source, calls } = fake({
      [COMMENTS]: ({ url }) => {
        const start = Number(url.searchParams.get('startAt'));
        // Jira caps this page at 60; ids count down from the newest (150).
        const ids = Array.from({ length: 60 }, (_, i) => 150 - start - i).filter((n) => n > 0);
        return { body: { startAt: start, total: 150, comments: ids.map(jiraComment) } };
      },
      [PROPERTIES]: {
        body: {
          values: [{ id: '30150', properties: [{ key: 'crewfloor', value: { key: 'k' } }] }],
        },
      },
    });
    const thread = await source.listComments('10001');
    expect(calls.map((c) => c.url.searchParams.get('maxResults'))).toEqual(['100', '40', '100']);
    expect(calls[0].url.searchParams.get('orderBy')).toBe('-created');
    expect(calls[2].body.ids).toHaveLength(100);
    expect(thread.truncated).toBe(true);
    expect(thread.comments).toHaveLength(100);
    expect(thread.comments[0].id).toBe('30051');
    expect(thread.comments.at(-1)).toEqual({
      id: '30150',
      author: 'Ada',
      body: 'Comment 150',
      createdAt: at(150),
      updatedAt: at(151),
      origin: 'crewfloor',
    });
  });

  it('reads an empty thread without the property lookup', async () => {
    const { source, calls } = fake({
      [COMMENTS]: { body: { startAt: 0, total: 0, comments: [] } },
    });
    expect(await source.listComments('10001')).toEqual({ comments: [], truncated: false });
    expect(calls).toHaveLength(1);
  });
});
