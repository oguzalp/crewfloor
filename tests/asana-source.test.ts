/**
 * Asana adapter against REST fixtures; no live Asana calls.
 * The fixtures in tests/fixtures/asana/ are SYNTHETIC and UNRECORDED (each carries a `_synthetic`
 * note): hand-written on 2026-12-06 from the Asana REST API reference and the rate-limit docs,
 * with neutral names and ids. Still to be confirmed by a scrubbed recording with
 * `curl -H "Authorization: Bearer $ASANA_ACCESS_TOKEN" https://app.asana.com/api/1.0/...`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { asanaTaskSource, markdownToPlain } from '../apps/runner/src/asana';
import { syncTaskSource } from '../apps/runner/src/task-sources';
import { redact } from '../packages/shared/src/index';

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/asana/${name}.json`, import.meta.url), 'utf8'));
const TOKEN = '2/1200000000000777/1209999999999999:0123456789abcdef0123456789abcdef';
const DATE = 'Sun, 06 Dec 2026 13:32:06 GMT';
const PROJECT = '1200000000000001';
const TASK = '1201000000000001';
const config = { projectGid: PROJECT, tag: 'agent', statusMap: { 'In Review': 'review' } };

type Reply = { status?: number; headers?: Record<string, string>; body?: unknown } | Error;
type Call = { route: string; url: URL; body: any };
type Route = Reply | ((call: Call) => Reply);
let unmatched: string[] = [];
afterEach(() => {
  // A request that no fixture covers fails the test, even if the adapter swallowed it.
  expect(unmatched).toEqual([]);
  unmatched = [];
});

/** A route table `METHOD /path` (after /api/1.0) → reply; every call is logged. */
function fake(routes: Record<string, Route>, sourceConfig: unknown = config) {
  const calls: Call[] = [];
  const waits: number[] = [];
  const request = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    expect(url.origin).toBe('https://app.asana.com');
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    const route = `${init?.method} ${url.pathname.replace('/api/1.0', '')}`;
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
    return new Response(text, {
      status: reply.status ?? 200,
      headers: { date: DATE, ...reply.headers },
    });
  }) as typeof fetch;
  const wait = async (ms: number) => waits.push(ms);
  return { calls, waits, source: asanaTaskSource(sourceConfig, TOKEN, request, wait) };
}

const LIST = 'GET /tasks';
const GET = `GET /tasks/${TASK}`;
const task = (completed: boolean, section: string) => ({
  body: {
    data: {
      ...fixture('tasks-first').data[0],
      completed,
      memberships: [{ project: { gid: PROJECT }, section: { name: section } }],
    },
  },
});

describe('Asana list', () => {
  it('pages open tasks of the project by offset, then re-reads by modified time', async () => {
    const { source, calls } = fake({
      [LIST]: ({ url }) => ({
        body: fixture(url.searchParams.get('offset') ? 'tasks-last' : 'tasks-first'),
      }),
    });
    const first = await source.list(null);
    expect(first.done).toBe(false);
    const params = Object.fromEntries(calls[0].url.searchParams);
    expect(params).toMatchObject({ project: PROJECT, limit: '100', completed_since: 'now' });
    expect(params.opt_fields).toContain('memberships.section.name');
    // The untagged task is filtered out; the section of another project does not count.
    expect(first.tasks).toEqual([
      {
        externalId: TASK,
        url: `https://app.asana.com/0/${PROJECT}/${TASK}`,
        title: 'Synthetic task 1',
        description: 'Goal\nSee https://example.com/spec',
        status: 'new',
        labels: ['agent'],
      },
      expect.objectContaining({ externalId: '1201000000000002', status: 'review' }),
    ]);

    const last = await source.list(first.cursor);
    expect(calls[1].url.searchParams.get('offset')).toBe('eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9');
    expect(calls[1].url.searchParams.get('completed_since')).toBe('now');
    expect(last.done).toBe(true);
    expect(last.tasks.map((t) => [t.title, t.status])).toEqual([
      ['Asana task 1201000000000003', 'new'],
      ['Synthetic task 4', 'done'],
    ]);
    // Next pass: every task modified since the pass start (response Date) minus 60 s.
    await source.list(last.cursor);
    expect(calls[2].url.searchParams.get('modified_since')).toBe('2026-12-06T13:31:06.000Z');
    expect(calls[2].url.searchParams.has('completed_since')).toBe(false);
    expect(calls[2].url.searchParams.has('offset')).toBe(false);
  });

  it('filters by section and starts a new pass from an unreadable cursor', async () => {
    const { source, calls } = fake(
      { [LIST]: { body: fixture('tasks-last') } },
      { projectGid: PROJECT, section: 'Doing' },
    );
    const page = await source.list('{"broken"');
    expect(calls[0].url.searchParams.get('completed_since')).toBe('now');
    expect(page.tasks.map((t) => t.externalId)).toEqual(['1201000000000003']);
  });

  it('get maps the task and returns null on 404', async () => {
    const { source } = fake({
      [GET]: task(false, 'In Review'),
      'GET /tasks/404': { status: 404, body: { errors: [{ message: 'Not found' }] } },
    });
    expect(await source.get(TASK)).toMatchObject({ externalId: TASK, status: 'review' });
    expect(await source.get('404')).toBeNull();
  });
});

describe('Asana updateStatus', () => {
  const SECTIONS = `GET /projects/${PROJECT}/sections`;
  const ADD = 'POST /sections/1203000000000002/addTask';
  const PUT = `PUT /tasks/${TASK}`;

  it('moves to a mapped section and flips completed for done and reopen', async () => {
    const writes: unknown[] = [];
    const log = (call: Call) => (writes.push([call.route, call.body]), { body: { data: {} } });
    const open = fake({ [GET]: task(false, 'To do'), [PUT]: log });
    await open.source.updateStatus(TASK, 'done');
    const done = fake({
      [GET]: task(true, 'To do'),
      [SECTIONS]: { body: fixture('sections') },
      [ADD]: log,
      [PUT]: log,
    });
    await done.source.updateStatus(TASK, 'review');
    expect(writes).toEqual([
      [PUT, { data: { completed: true } }],
      [ADD, { data: { task: TASK } }],
      [PUT, { data: { completed: false } }],
    ]);
  });

  it('does nothing when the status already maps or the target has no section', async () => {
    const { source, calls } = fake({ [GET]: task(false, 'To do') });
    await source.updateStatus(TASK, 'new');
    await source.updateStatus(TASK, 'in_progress');
    expect(calls.map((x) => x.route)).toEqual([GET, GET]);
  });

  it('names a missing task and a missing section', async () => {
    const { source } = fake(
      {
        [GET]: task(false, 'To do'),
        'GET /tasks/404': { status: 404, body: {} },
        [SECTIONS]: { body: { data: [] } },
      },
      { projectGid: PROJECT, statusMap: { Blocked: 'blocked' } },
    );
    await expect(source.updateStatus('404', 'done')).rejects.toThrow(
      'Asana task 404 was not found',
    );
    await expect(source.updateStatus(TASK, 'blocked')).rejects.toThrow(
      'Asana project has no section named "Blocked"',
    );
  });
});

describe('Asana updateFields (#94)', () => {
  const tagged = (tags: { gid: string; name: string }[]) => ({
    body: { data: { ...fixture('tasks-first').data[0], tags } },
  });

  it('updates name and notes, adds a found or new tag, removes a tag, keeps the filter tag', async () => {
    const writes: unknown[] = [];
    const log = (call: Call) => (writes.push([call.route, call.body]), { body: { data: {} } });
    const { source } = fake({
      [GET]: tagged([
        { gid: 't-agent', name: 'agent' },
        { gid: 't-old', name: 'old' },
      ]),
      [`PUT /tasks/${TASK}`]: log,
      [`GET /projects/${PROJECT}`]: { body: { data: { workspace: { gid: 'ws-1' } } } },
      'GET /workspaces/ws-1/typeahead': ({ url }) => ({
        body: {
          data:
            url.searchParams.get('query') === 'manual' ? [{ gid: 't-manual', name: 'Manual' }] : [],
        },
      }),
      'POST /tags': (call) => (
        writes.push([call.route, call.body]),
        { body: { data: { gid: 't-new' } } }
      ),
      [`POST /tasks/${TASK}/addTag`]: log,
      [`POST /tasks/${TASK}/removeTag`]: log,
    });
    await source.updateFields(TASK, {
      title: 'Name',
      description: 'Notes',
      addLabels: ['manual', 'fresh'],
      removeLabels: ['old', 'agent'],
    });
    expect(writes).toEqual([
      [`PUT /tasks/${TASK}`, { data: { name: 'Name', notes: 'Notes' } }],
      [`POST /tasks/${TASK}/addTag`, { data: { tag: 't-manual' } }],
      ['POST /tags', { data: { name: 'fresh', workspace: 'ws-1' } }],
      [`POST /tasks/${TASK}/addTag`, { data: { tag: 't-new' } }],
      [`POST /tasks/${TASK}/removeTag`, { data: { tag: 't-old' } }],
    ]);
  });

  it('imports tags as labels', async () => {
    const { source } = fake({ [GET]: tagged([{ gid: 't-1', name: 'ready' }]) });
    expect((await source.get(TASK))?.labels).toEqual(['ready']);
  });
});

describe('Asana comment', () => {
  const STORIES = `GET /tasks/${TASK}/stories`;
  const ADD = `POST /tasks/${TASK}/stories`;

  it('posts plain text with a ref line when no story has it', async () => {
    const created: any[] = [];
    const { source, calls } = fake({
      [STORIES]: { body: fixture('stories-page') },
      [ADD]: ({ body }) => (created.push(body), { status: 201, body: fixture('story-created') }),
    });
    await source.comment(TASK, '**Crewfloor run completed** by Dev\n\n- [PR](https://x.y/1)', 'k');
    expect(calls[0].url.searchParams.get('limit')).toBe('100');
    expect(created).toEqual([
      {
        data: {
          text: expect.stringMatching(
            /^Crewfloor run completed by Dev\n\n- PR \(https:\/\/x\.y\/1\)\n\nCrewfloor ref [0-9a-f]{12}$/,
          ),
        },
      },
    ]);
  });

  it('posts exactly once after a lost reply and after a 429 on the post', async () => {
    const stored: string[] = [];
    let limited = true;
    const { source, calls, waits } = fake({
      [STORIES]: () => ({ body: { data: stored.map((text) => ({ text })), next_page: null } }),
      [ADD]: ({ body }) => {
        if (limited) return ((limited = false), { status: 429, headers: { 'retry-after': '3' } });
        // Asana stores the story, but the reply never reaches the runner.
        stored.push(body.data.text);
        return stored.length === 1
          ? new Error('socket hang up')
          : { status: 201, body: fixture('story-created') };
      },
    });
    await expect(source.comment(TASK, 'Done', 'run:1:result')).rejects.toThrow('socket hang up');
    await source.comment(TASK, 'Done', 'run:1:result');
    expect(waits).toEqual([3000]);
    expect(stored).toHaveLength(1);
    await source.link(TASK, 'https://github.com/o/r/pull/1', 'PR', 'link:1');
    expect(stored[1]).toMatch(/^PR \(https:\/\/github\.com\/o\/r\/pull\/1\)\n\nCrewfloor ref /);
    expect(calls.filter((x) => x.route === ADD)).toHaveLength(3);
  });

  it('turns Markdown links into plain text', () => {
    expect(markdownToPlain('[https://a.b](https://a.b) and [x](ftp://y)')).toBe(
      'https://a.b and [x](ftp://y)',
    );
  });
});

describe('Asana rate limits and failures', () => {
  it('waits Retry-After on a 429 and retries the same request', async () => {
    let attempts = 0;
    const { source, waits } = fake({
      [LIST]: () =>
        ++attempts < 3
          ? { status: 429, headers: { 'retry-after': '2' }, body: fixture('rate-limited') }
          : { body: fixture('tasks-last') },
    });
    const page = await source.list(null);
    expect(page.tasks).toHaveLength(2);
    expect(waits).toEqual([2000, 2000]);
  });

  it('gives up after three attempts, or at once on a long wait, with the retry time', async () => {
    const busy = fake({ [LIST]: { status: 429, headers: { 'retry-after': '1' } } });
    await expect(busy.source.list(null)).rejects.toThrow(/^Asana rate limit reached; retry after/);
    expect(busy.calls).toHaveLength(3);
    const long = fake({ [LIST]: { status: 429, headers: { 'retry-after': '120' } } });
    await expect(long.source.list(null)).rejects.toThrow(/^Asana rate limit reached/);
    expect(long.calls).toHaveLength(1);
    expect(long.waits).toEqual([]);
  });

  const failure = async (reply: Reply) => {
    const { source } = fake({ [LIST]: reply });
    const error = await source.list(null).then(
      () => null,
      (e: Error) => e.message,
    );
    expect(error).not.toContain(TOKEN);
    expect(error).not.toContain('\n');
    return error;
  };

  it('names each cause in one line without the token', async () => {
    expect(await failure({ status: 401, body: '' })).toBe('Asana rejected the access token');
    expect(await failure({ status: 403, body: {} })).toBe(
      `Asana refused list tasks: check the account's access to project ${PROJECT}`,
    );
    expect(await failure({ status: 404, body: {} })).toMatch(/^Asana returned 404 for list tasks/);
    expect(await failure({ status: 400, body: fixture('error-400') })).toBe(
      'Asana 400 for list tasks: project: Not a recognized ID: 1200000000000404',
    );
    expect(await failure({ status: 502, body: '<html>\n</html>' })).toBe(
      'Asana 502 for list tasks: <html> </html>',
    );
    expect(await failure({ body: '<html>' })).toBe('Asana sent invalid JSON for list tasks');
    expect(await failure({ body: { data: [{ gid: 'x' }] } })).toMatch(
      /^Asana sent an unexpected list tasks reply: data\.0\.gid /,
    );
    expect(
      await failure(new DOMException('The operation was aborted due to timeout', 'TimeoutError')),
    ).toBe('Asana did not answer list tasks within 30 s');
  });

  it('refuses a missing token and a bad config before any request', () => {
    expect(() => asanaTaskSource(config, undefined)).toThrow('Asana access token is missing');
    expect(() => asanaTaskSource({ ...config, projectGid: 'abc' }, TOKEN)).toThrow(
      'Use the Asana project id',
    );
    expect(() => asanaTaskSource({ ...config, statusMap: { Done: 'finished' } }, TOKEN)).toThrow();
  });

  it('redacts an Asana token that a tracker echoes back', () => {
    expect(redact(`echo ${TOKEN} end`)).toBe('echo [REDACTED] end');
    expect(redact('legacy 1/1200000000000777:0123456789abcdef0123 end')).toBe(
      'legacy [REDACTED] end',
    );
  });

  it('reports an unset env var through the real factory without calling Asana', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const failures: string[] = [];
    await syncTaskSource(
      {
        sourceId: randomUUID(),
        kind: 'asana',
        config,
        connection: { name: 'Asana', credentialRef: 'CREWFLOOR_TEST_UNSET_ASANA_TOKEN' },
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
    expect(failures).toEqual(['Connection "Asana" is not configured on this host']);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

// Synthetic story pages (not recorded), shaped like GET /tasks/{gid}/stories.
describe('Asana listComments', () => {
  const STORIES = `GET /tasks/${TASK}/stories`;
  const at = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString();
  const story = (n: number, extra: Record<string, unknown> = {}) => ({
    gid: String(1300000000000000 + n),
    resource_subtype: 'comment_added',
    text: `Comment ${n}`,
    created_at: at(n),
    created_by: { name: 'Ada' },
    ...extra,
  });

  it('pages with offset, keeps comment stories only and marks its own by the ref line', async () => {
    const { source, calls } = fake({
      [STORIES]: ({ url }) =>
        url.searchParams.get('offset')
          ? { body: { data: [story(3, { created_by: null })], next_page: null } }
          : {
              body: {
                data: [
                  story(1, { text: 'Run done\n\nCrewfloor ref 0123456789ab' }),
                  story(2, { resource_subtype: 'section_changed', text: 'moved' }),
                ],
                next_page: { offset: 'next-1' },
              },
            },
    });
    const thread = await source.listComments(TASK);
    expect(calls[0].url.searchParams.get('opt_fields')).toContain('resource_subtype');
    expect(thread).toEqual({
      truncated: false,
      comments: [
        expect.objectContaining({ body: 'Run done', origin: 'crewfloor', author: 'Ada' }),
        expect.objectContaining({ body: 'Comment 3', origin: 'tracker', author: 'Asana' }),
      ],
    });
  });

  it('keeps the newest 100 and stops at 10 pages, flagged as truncated', async () => {
    let n = 0;
    const { source, calls } = fake({
      [STORIES]: () => ({
        body: {
          data: Array.from({ length: 100 }, () => story(++n)),
          next_page: { offset: `o${n}` },
        },
      }),
    });
    const thread = await source.listComments(TASK);
    expect(calls).toHaveLength(10);
    expect(thread.truncated).toBe(true);
    expect(thread.comments).toHaveLength(100);
    expect(thread.comments.at(-1)?.createdAt).toBe(at(1000));
  });
});
