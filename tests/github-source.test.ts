/**
 * GitHub Issues adapter against recorded REST responses; no live GitHub calls.
 * Fixtures recorded 2026-11-25 from the public repository cli/cli with
 * `gh api "repos/cli/cli/issues?state=open&sort=updated&direction=desc&per_page=100" --jq <trim>`
 * (also `labels=bug,enhancement` with state open and all, `issues/8659`, `issues/8659/comments`,
 * `repos/cli/no-such-repo-xyz/issues` for the 404). The trim keeps the fields the adapter reads plus
 * `comments` (unknown to it) and cuts bodies to 300 characters. rate-limit.json is the documented
 * body, since a limit cannot be recorded on demand. The same recording confirmed that a
 * comma-separated `labels` filter is AND: bug 100+, enhancement 100+, bug,enhancement 3.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { githubTaskSource } from '../apps/runner/src/github';
import { syncTaskSource } from '../apps/runner/src/task-sources';

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/github/${name}.json`, import.meta.url), 'utf8'));
const TOKEN = 'ghp_FAKEtoken0123456789abcdefABCDEF';
const DATE = 'Wed, 25 Nov 2026 13:32:06 GMT';
const config = {
  owner: 'cli',
  repo: 'cli',
  labels: ['bug', 'enhancement'],
  milestone: 7,
  statusLabels: { in_progress: 'priority-3', blocked: 'priority-2', review: 'needs-review' },
};
const list = (extra: string) =>
  `GET /repos/cli/cli/issues?state=${extra}&sort=updated&direction=asc&per_page=100`;
const filter = '&labels=bug%2Cenhancement&milestone=7';
const ISSUE = '/repos/cli/cli/issues/8659';

type Reply = { status?: number; headers?: Record<string, string>; body?: unknown } | Error;
type Route = Reply | ((body: unknown) => Reply);
let unmatched: string[] = [];
afterEach(() => {
  // A request that no fixture covers fails the test, even if the adapter swallowed it.
  expect(unmatched).toEqual([]);
  unmatched = [];
});

/** A route table `METHOD path?query` → reply; every call is logged. */
function fake(routes: Record<string, Route>, overrides: object = {}) {
  const calls: string[] = [];
  const request = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const key = `${init?.method ?? 'GET'} ${u.pathname}${u.search}`;
    calls.push(key);
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    const route = routes[key];
    if (!route) {
      unmatched.push(key);
      throw new Error(`No fixture for ${key}`);
    }
    const reply =
      typeof route === 'function' ? route(init?.body && JSON.parse(String(init.body))) : route;
    if (reply instanceof Error) throw reply;
    const status = reply.status ?? 200;
    const text = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body ?? null);
    return new Response(status === 204 ? null : text, {
      status,
      headers: { date: DATE, ...reply.headers },
    });
  }) as typeof fetch;
  return { calls, source: githubTaskSource({ ...config, ...overrides }, TOKEN, request) };
}

describe('GitHub list', () => {
  it('imports the first page of open issues, drops PRs and truncates long fields', async () => {
    const page = fixture('issues-open-page1');
    page[0] = { ...page[0], title: 'T'.repeat(250), body: 'B'.repeat(31000) };
    const { source, calls } = fake({ [`${list('open')}&page=1${filter}`]: { body: page } });
    const result = await source.list(null);
    expect(calls).toHaveLength(1);
    const prs = page.filter((x: any) => x.pull_request).length;
    expect(prs).toBeGreaterThan(0);
    expect(result.tasks).toHaveLength(100 - prs);
    expect(result.tasks[0].title).toHaveLength(200);
    expect(result.tasks[0].description).toHaveLength(30000);
    expect(result.tasks.find((x) => x.externalId === '15147')?.status).toBe('in_progress');
    // #136: the key people type for an issue.
    expect(result.tasks.find((x) => x.externalId === '15147')?.key).toBe('#15147');
    expect(result.tasks.find((x) => x.externalId === '3292')).toMatchObject({
      url: 'https://github.com/cli/cli/issues/3292',
      status: 'new',
      labels: ['enhancement', 'core'],
      milestone: null,
    });
    // A full page has more behind it; page 2 keeps the pass start of page 1.
    expect(result.done).toBe(false);
    expect(JSON.parse(result.cursor!)).toEqual({
      state: 'open',
      since: null,
      page: 2,
      passStart: new Date(DATE).toISOString(),
    });
  });

  it('ends the pass on a short page and re-reads all states since the pass start', async () => {
    const passStart = new Date(DATE).toISOString();
    const cursor = JSON.stringify({ state: 'open', since: null, page: 2, passStart });
    const since = new Date(Date.parse(passStart) - 60_000).toISOString();
    const sinceQuery = `&since=${encodeURIComponent(since)}`;
    const { source } = fake({
      [`${list('open')}&page=2${filter}`]: {
        body: fixture('issues-open-page2'),
        headers: { date: 'Wed, 25 Nov 2026 14:00:00 GMT' },
      },
      [`${list('all')}&page=1${filter}${sinceQuery}`]: { body: fixture('issues-all-since') },
    });
    const end = await source.list(cursor);
    expect(end.tasks.map((x) => x.externalId)).toEqual(['8659']);
    expect(end.done).toBe(true);
    expect(JSON.parse(end.cursor!)).toEqual({ state: 'all', since, page: 1, passStart: null });
    const next = await source.list(end.cursor);
    expect(next.tasks.map((x) => [x.externalId, x.status])).toEqual([
      ['14495', 'done'],
      ['8659', 'new'],
      ['316', 'done'],
    ]);
  });

  it('matches any label here, and takes every issue without a label filter', async () => {
    const body = fixture('issues-open-page1');
    const issues = body.filter((x: any) => !x.pull_request);
    const unlabelled = `${list('open')}&page=1`;
    const any = fake({ [unlabelled]: { body } }, { match: 'any_label', milestone: null });
    const found = await any.source.list(null);
    const wanted = issues.filter((x: any) =>
      x.labels.some((l: any) => ['bug', 'enhancement'].includes(l.name)),
    );
    expect(wanted.length).toBeGreaterThan(0);
    expect(wanted.length).toBeLessThan(issues.length);
    expect(found.tasks.map((x) => x.externalId)).toEqual(wanted.map((x: any) => String(x.number)));
    // A page with few matches is still a full page: the pass goes on.
    expect(found.done).toBe(false);
    const every = { match: 'every_issue', labels: [], milestone: null };
    const all = await fake({ [unlabelled]: { body } }, every).source.list(null);
    expect(all.tasks).toHaveLength(issues.length);
  });

  it('restarts the pass from a garbage cursor', async () => {
    const { source, calls } = fake({
      [`${list('open')}&page=1${filter}`]: { body: fixture('issues-open-page2') },
    });
    expect((await source.list('not json')).tasks).toHaveLength(1);
    expect((await source.list('{"state":"weird"}')).done).toBe(true);
    expect(calls).toHaveLength(2);
  });
});

describe('GitHub updateStatus', () => {
  const issue = (state: string, labels: string[]) => ({
    body: { ...fixture('issue-8659'), state, labels: labels.map((name) => ({ name })) },
  });

  it('closes the issue and removes status labels, a 404 label counts as removed', async () => {
    const patched: unknown[] = [];
    const { source, calls } = fake({
      [`GET ${ISSUE}`]: issue('open', ['bug', 'enhancement', 'priority-3', 'needs-review']),
      [`PATCH ${ISSUE}`]: (body) => (patched.push(body), { body: fixture('issue-8659') }),
      [`DELETE ${ISSUE}/labels/priority-3`]: { body: [] },
      [`DELETE ${ISSUE}/labels/needs-review`]: { status: 404, body: fixture('not-found') },
    });
    await source.updateStatus('8659', 'done');
    expect(patched).toEqual([{ state: 'closed', state_reason: 'completed' }]);
    expect(calls).not.toContain(`DELETE ${ISSUE}/labels/bug`);
  });

  it('reopens and swaps to the target status label, and is a no-op when applied', async () => {
    const posted: unknown[] = [];
    const { source, calls } = fake({
      [`GET ${ISSUE}`]: issue('closed', ['bug', 'enhancement', 'priority-3']),
      [`PATCH ${ISSUE}`]: (body) => (posted.push(body), { body: {} }),
      [`DELETE ${ISSUE}/labels/priority-3`]: { body: [] },
      [`POST ${ISSUE}/labels`]: (body) => (posted.push(body), { body: [] }),
    });
    await source.updateStatus('8659', 'review');
    expect(posted).toEqual([{ state: 'open' }, { labels: ['needs-review'] }]);
    expect(calls).toContain(`DELETE ${ISSUE}/labels/priority-3`);
    const applied = fake({ [`GET ${ISSUE}`]: issue('open', ['bug', 'needs-review']) });
    await applied.source.updateStatus('8659', 'review');
    expect(applied.calls).toEqual([`GET ${ISSUE}`]);
  });
});

describe("GitHub's own issue status", () => {
  const native = (name: string, category: string, labels: string[] = [], state = 'open') => ({
    body: {
      ...fixture('issue-8659'),
      state,
      status: { id: 9, name, category },
      labels: labels.map((x) => ({ name: x })),
    },
  });
  const blockedOnly = { statusLabels: { blocked: 'blocked' } };
  const read = async (reply: Reply, overrides: object = blockedOnly) =>
    (await fake({ [`GET ${ISSUE}`]: reply }, overrides).source.get('8659'))?.status;

  it('reads it where no label is chosen, and survives a changed shape', async () => {
    expect(await read(native('Backlog', 'backlog'))).toBe('new');
    expect(await read(native('Todo', 'planned'))).toBe('new');
    expect(await read(native('In progress', 'started'))).toBe('in_progress');
    expect(await read(native('In review', 'started'))).toBe('review');
    expect(await read(native('In progress', 'started', ['blocked']))).toBe('blocked');
    expect(await read(native('Done', 'completed', [], 'closed'))).toBe('done');
    // A chosen label decides alone.
    expect(await read(native('In progress', 'started'), {})).toBe('new');
    const odd = { body: { ...fixture('issue-8659'), labels: [], status: 'started' } };
    expect(await read(odd)).toBe('new');
  });

  const write = async (reply: Reply, status: 'new' | 'in_progress' | 'review' | 'blocked') => {
    const sent: unknown[] = [];
    const log = (body: unknown) => (sent.push(body), { body: {} });
    const { source } = fake(
      {
        [`GET ${ISSUE}`]: reply,
        [`PATCH ${ISSUE}`]: log,
        [`POST ${ISSUE}/labels`]: log,
        [`DELETE ${ISSUE}/labels/blocked`]: { body: [] },
      },
      blockedOnly,
    );
    await source.updateStatus('8659', status);
    return sent;
  };

  it('writes it once, with the state when the issue reopens, and a label for blocked', async () => {
    const backlog = native('Backlog', 'backlog');
    expect(await write(backlog, 'in_progress')).toEqual([{ status: 'In progress' }]);
    expect(await write(native('In progress', 'started'), 'in_progress')).toEqual([]);
    expect(await write(native('In progress', 'started'), 'review')).toEqual([
      { status: 'In review' },
    ]);
    expect(await write(native('In progress', 'started'), 'new')).toEqual([{ status: 'Todo' }]);
    expect(await write(backlog, 'new')).toEqual([]);
    expect(await write(backlog, 'blocked')).toEqual([{ labels: ['blocked'] }]);
    expect(await write(native('Done', 'completed', [], 'closed'), 'in_progress')).toEqual([
      { state: 'open', status: 'In progress' },
    ]);
  });
});

describe('GitHub updateFields (#94)', () => {
  const issue = (labels: string[]) => ({
    body: { ...fixture('issue-8659'), labels: labels.map((name) => ({ name })) },
  });

  it('patches title, body and the label list in one call and never drops a filter label', async () => {
    const patched: unknown[] = [];
    const { source } = fake({
      [`GET ${ISSUE}`]: issue(['bug', 'enhancement', 'priority-3']),
      [`PATCH ${ISSUE}`]: (body) => (patched.push(body), { body: {} }),
    });
    await source.updateFields('8659', {
      title: 'New title',
      description: 'New body',
      addLabels: ['manual', 'BUG'],
      removeLabels: ['priority-3', 'enhancement'],
    });
    expect(patched).toEqual([
      { title: 'New title', body: 'New body', labels: ['bug', 'enhancement', 'manual'] },
    ]);
  });

  it('sends no labels when the change is already applied', async () => {
    const patched: unknown[] = [];
    const { source } = fake({
      [`GET ${ISSUE}`]: issue(['bug', 'manual']),
      [`PATCH ${ISSUE}`]: (body) => (patched.push(body), { body: {} }),
    });
    await source.updateFields('8659', { title: 'T', addLabels: ['manual'], removeLabels: [] });
    expect(patched).toEqual([{ title: 'T' }]);
  });
});

describe('GitHub comment', () => {
  const comments = `GET ${ISSUE}/comments?per_page=100&page=1`;

  it('appends the key marker and posts once', async () => {
    const posted: any[] = [];
    const { source } = fake({
      [comments]: { body: fixture('comments-8659') },
      [`POST ${ISSUE}/comments`]: (body) => (posted.push(body), { status: 201, body: {} }),
    });
    await source.comment('8659', 'Done', 'run:1:result');
    expect(posted).toEqual([{ body: 'Done\n\n<!-- crewfloor:run:1:result -->' }]);
  });

  it('does not post again after a lost reply', async () => {
    const thread: { body: string }[] = fixture('comments-8659');
    const { source, calls } = fake({
      [comments]: () => ({ body: thread }),
      // GitHub stores the comment, but the reply never reaches the runner.
      [`POST ${ISSUE}/comments`]: (body) => (thread.push(body as any), new Error('socket hang up')),
    });
    await expect(source.comment('8659', 'Done', 'k')).rejects.toThrow('socket hang up');
    await source.comment('8659', 'Done', 'k');
    await source.link('8659', 'https://github.com/cli/cli/pull/1', 'PR', 'k');
    expect(calls.filter((x) => x.startsWith('POST'))).toHaveLength(1);
  });

  it('returns null for a missing issue and refuses a non-numeric id', async () => {
    const { source } = fake({ [`GET ${ISSUE}`]: { status: 404, body: fixture('not-found') } });
    expect(await source.get('8659')).toBeNull();
    await expect(source.get('../x')).rejects.toThrow('not a GitHub issue number');
  });
});

describe('GitHub failures', () => {
  const route = `${list('open')}&page=1${filter}`;
  const failure = async (reply: Reply) => {
    const { source } = fake({ [route]: reply });
    const error = await source.list(null).then(
      () => null,
      (e: Error) => e.message,
    );
    expect(error).not.toContain(TOKEN);
    return error;
  };

  it('names each cause in one line without the token', async () => {
    expect(await failure({ status: 401, body: { message: 'Bad credentials' } })).toBe(
      'GitHub rejected the token',
    );
    expect(await failure({ status: 404, body: fixture('not-found') })).toContain(
      'GitHub returned 404 for cli/cli',
    );
    expect(
      await failure({
        status: 403,
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1795616949' },
        body: fixture('rate-limit'),
      }),
    ).toBe(`GitHub rate limit reached; retry after ${new Date(1795616949000).toISOString()}`);
    expect(
      await failure({ status: 429, headers: { 'retry-after': '30' }, body: fixture('rate-limit') }),
    ).toMatch(/^GitHub rate limit reached; retry after \d{4}-/);
    expect(await failure({ status: 403, body: { message: 'Resource not accessible' } })).toBe(
      `GitHub 403 for ${route}: Resource not accessible`,
    );
    expect(await failure({ body: '<html>' })).toContain('GitHub sent invalid JSON');
    expect(await failure({ body: [{ number: 'one' }] })).toMatch(
      /^GitHub sent an unexpected issue list: 0\.number /,
    );
    expect(
      await failure(new DOMException('The operation was aborted due to timeout', 'TimeoutError')),
    ).toContain('did not answer');
  });

  it('refuses a missing token and a bad config before any request', () => {
    expect(() => githubTaskSource(config, undefined)).toThrow('GitHub token is missing');
    expect(() => githubTaskSource({ owner: 'cli' }, TOKEN)).toThrow('repo');
  });

  it('reports an unset env var through the real factory without calling GitHub', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const failures: string[] = [];
    await syncTaskSource(
      {
        sourceId: randomUUID(),
        kind: 'github',
        config,
        connection: { name: 'GitHub', credentialRef: 'CREWFLOOR_TEST_UNSET_GITHUB_TOKEN' },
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
    expect(failures).toEqual(['Connection "GitHub" is not configured on this host']);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

// Synthetic comment threads (not recorded), shaped like GET /repos/{o}/{r}/issues/{n}/comments.
describe('GitHub listComments', () => {
  const at = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString();
  const ghComment = (n: number, extra: Record<string, unknown> = {}) => ({
    id: 900000 + n,
    body: `Comment ${n}`,
    user: { login: 'octocat' },
    created_at: at(n),
    updated_at: at(n),
    ...extra,
  });
  const issue = (comments: number) => ({ ...fixture('issue-8659'), comments });
  const page = (n: number) => `GET ${ISSUE}/comments?per_page=100&page=${n}`;

  it('reads the last two pages and keeps the newest 100, flagged as truncated', async () => {
    const range = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => ghComment(from + i));
    const { source, calls } = fake({
      [`GET ${ISSUE}`]: { body: issue(250) },
      [page(2)]: { body: range(101, 200) },
      [page(3)]: { body: range(201, 250) },
    });
    const thread = await source.listComments('8659');
    expect(calls).toHaveLength(3);
    expect(thread.truncated).toBe(true);
    expect(thread.comments).toHaveLength(100);
    expect(thread.comments[0].id).toBe('900151');
    expect(thread.comments.at(-1)).toEqual({
      id: '900250',
      author: 'octocat',
      body: 'Comment 250',
      createdAt: at(250),
      updatedAt: at(250),
      origin: 'tracker',
    });
  });

  it('marks its own comment by the marker and strips it; an edit keeps its updated time', async () => {
    const { source } = fake({
      [`GET ${ISSUE}`]: { body: issue(2) },
      [page(1)]: {
        body: [
          ghComment(1, { body: 'Run done\n\n<!-- crewfloor:run:1:result -->' }),
          ghComment(2, { updated_at: at(9), user: null }),
        ],
      },
    });
    const thread = await source.listComments('8659');
    expect(thread.truncated).toBe(false);
    expect(thread.comments.map((c) => [c.origin, c.body, c.author, c.updatedAt])).toEqual([
      ['crewfloor', 'Run done', 'octocat', at(1)],
      ['tracker', 'Comment 2', 'ghost', at(9)],
    ]);
  });

  it('makes no comment call for an issue without comments', async () => {
    const { source, calls } = fake({ [`GET ${ISSUE}`]: { body: issue(0) } });
    expect(await source.listComments('8659')).toEqual({ comments: [], truncated: false });
    expect(calls).toHaveLength(1);
  });
});
