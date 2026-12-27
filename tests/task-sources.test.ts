import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { TaskSource } from '../packages/shared/src/index';
import { syncTaskSource } from '../apps/runner/src/task-sources';

function fakeSource(log: string[], pages = 1): TaskSource {
  return {
    list: async (cursor) => {
      const n = Number(cursor ?? 0);
      log.push(`list:${cursor}`);
      return { tasks: [], cursor: String(n + 1), done: n + 1 >= pages };
    },
    get: async () => null,
    getMany: async () => [],
    search: async () => ({ tasks: [], cursor: null, done: true }),
    updateStatus: async (id, status) => {
      log.push(`status:${id}:${status}`);
    },
    comment: async (id, body, key) => {
      log.push(`comment:${id}:${key}`);
    },
    link: async () => {
      throw new Error('link refused');
    },
    updateFields: async (id) => {
      log.push(`fields:${id}`);
    },
    listComments: async (id) => {
      log.push(`comments:${id}`);
      return { comments: [], truncated: false };
    },
  };
}
const noFail = async () => {
  throw new Error('unexpected failure report');
};
const noComments = async () => {};
const command = (outbox: unknown[] = [], extra: Record<string, unknown> = {}) => ({
  sourceId: randomUUID(),
  kind: 'fake',
  config: {},
  connection: null,
  cursor: null,
  outbox,
  ...extra,
});
const item = (op: string, payload: Record<string, unknown>, key: string | null = null) => ({
  id: randomUUID(),
  externalId: 'E-1',
  op,
  payload,
  key,
});

describe('syncTaskSource', () => {
  it('pushes the outbox, reports it first as an empty page, then pulls', async () => {
    const log: string[] = [];
    const posts: any[] = [];
    const status = item('status', { status: 'review' });
    const comment = item('comment', { body: 'Hi' }, 'k1');
    const link = item('link', { url: 'https://example.com', title: 'PR' }, 'k2');
    await syncTaskSource(
      command([status, comment, link]),
      async (_id, body) => {
        log.push('post');
        posts.push(body);
      },
      noFail,
      noComments,
      { fake: () => fakeSource(log, 2) },
    );
    expect(log).toEqual([
      'status:E-1:review',
      'comment:E-1:k1',
      'post',
      'list:null',
      'post',
      'list:1',
      'post',
      'comments:E-1',
    ]);
    expect(posts[0].delivered).toEqual([status.id, comment.id]);
    expect(posts[0].failed).toEqual([{ id: link.id, error: 'link refused' }]);
    expect(posts[0]).toMatchObject({ tasks: [], cursor: null, done: false });
    expect(posts[1].delivered).toBeUndefined();
  });

  it('#218: drops a status that would reopen a closed item, unless a person asked for it', async () => {
    const run = async (payload: Record<string, unknown>) => {
      const log: string[] = [];
      const posts: any[] = [];
      const closed = {
        externalId: 'E-1',
        url: 'https://tracker.test/1',
        title: 'Closed',
        description: '',
        status: 'done' as const,
      };
      const change = item('status', payload);
      await syncTaskSource(
        command([change]),
        async (_id, body) => void posts.push(body),
        noFail,
        noComments,
        { fake: () => ({ ...fakeSource(log), get: async () => closed }) },
      );
      expect(posts[0].delivered).toEqual([change.id]);
      return { pushed: log.filter((x) => x.startsWith('status')), tasks: posts[0].tasks };
    };
    expect(await run({ status: 'blocked' })).toMatchObject({
      pushed: [],
      tasks: [{ externalId: 'E-1', status: 'done', updateOnly: true }],
    });
    expect(await run({ status: 'new', reopen: true })).toEqual({
      pushed: ['status:E-1:new'],
      tasks: [],
    });
  });

  it('names the lease on every page and on a failure (#53)', async () => {
    const leaseId = randomUUID();
    const posts: any[] = [];
    await syncTaskSource(
      command([item('status', { status: 'review' })], { leaseId }),
      async (_id, body) => {
        posts.push(body);
      },
      noFail,
      noComments,
      { fake: () => fakeSource([], 2) },
    );
    expect(posts.length).toBeGreaterThan(1);
    expect(posts.every((p) => p.leaseId === leaseId)).toBe(true);
    const leases: (string | undefined)[] = [];
    await syncTaskSource(
      command([], { kind: 'nope', leaseId }),
      async () => {},
      async (_id, _error, lease) => {
        leases.push(lease);
      },
      noComments,
      {},
    );
    expect(leases).toEqual([leaseId]);
  });

  it('stops after 20 pages', async () => {
    const log: string[] = [];
    let posts = 0;
    await syncTaskSource(command(), async () => posts++, noFail, noComments, {
      fake: () => fakeSource(log, 100),
    });
    expect(posts).toBe(20);
  });

  it('reports an unknown kind and a missing credential before any tracker call', async () => {
    const log: string[] = [];
    const factories = { fake: () => fakeSource(log) };
    const post = async () => log.push('post');
    const reports: string[] = [];
    const fail = async (_id: string, error: string) => reports.push(error);
    await syncTaskSource(command([], { kind: 'nope' }), post, fail, noComments, factories);
    const connection = { name: 'Tracker', credentialRef: 'CREWFLOOR_UNSET_TRACKER_KEY' };
    await syncTaskSource(command([], { connection }), post, fail, noComments, factories);
    expect(reports).toEqual([
      'Unknown task source kind "nope"',
      'Connection "Tracker" is not configured on this host',
    ]);
    expect(log).toEqual([]);
  });

  it('keeps the outbox report when the pull fails, and reports the failure redacted', async () => {
    const posts: any[] = [];
    const reports: string[] = [];
    const status = item('status', { status: 'review' });
    const source = {
      ...fakeSource([]),
      list: async () => {
        throw new Error('tracker down, token sk-ant-api03-abcdefghijklmnop1234');
      },
    };
    await syncTaskSource(
      command([status]),
      async (_id, body) => posts.push(body),
      async (_id, error) => reports.push(error),
      noComments,
      { fake: () => source },
    );
    expect(posts).toHaveLength(1);
    expect(posts[0].delivered).toEqual([status.id]);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain('tracker down');
    expect(reports[0]).not.toContain('abcdefghijklmnop1234');
  });

  it('fails an outbox item with a malformed payload without calling the tracker', async () => {
    const posts: any[] = [];
    const log: string[] = [];
    const bad = item('comment', { body: 42 }, 'k9');
    await syncTaskSource(
      command([bad]),
      async (_id, body) => posts.push(body),
      noFail,
      noComments,
      {
        fake: () => fakeSource(log),
      },
    );
    expect(log).toEqual(['list:null']);
    expect(posts[0].failed).toHaveLength(1);
    expect(posts[0].failed[0].id).toBe(bad.id);
  });
});

describe('syncTaskSource comments', () => {
  const thread = (id: string) => ({
    comments: [
      {
        id: `c-${id}`,
        author: 'Ada',
        body: 'Hi',
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
        origin: 'tracker' as const,
      },
    ],
    truncated: false,
  });
  const source = (log: string[], broken = ''): TaskSource => ({
    ...fakeSource(log),
    list: async () => ({
      tasks: ['A', 'B'].map((n) => ({
        externalId: n,
        url: `https://t.test/${n}`,
        title: n,
        description: '',
        status: 'new' as const,
      })),
      cursor: '1',
      done: true,
    }),
    listComments: async (id) => {
      log.push(`comments:${id}`);
      if (id === broken)
        throw new Error('thread unreadable, token sk-ant-api03-abcdefghijklmnop1234');
      return thread(id);
    },
  });

  it('reads the thread of every pulled task and every active one, once each, after the pages', async () => {
    const log: string[] = [];
    const threads: any[] = [];
    await syncTaskSource(
      command([], { active: ['B', 'C'] }),
      async () => log.push('post'),
      noFail,
      async (_id, body) => threads.push(body),
      { fake: () => source(log) },
    );
    expect(log).toEqual(['post', 'comments:B', 'comments:C', 'comments:A']);
    expect(threads.map((t) => t.externalId)).toEqual(['B', 'C', 'A']);
    expect(threads[0]).toEqual({ externalId: 'B', ...thread('B') });
  });

  it('keeps the page and the other threads when one thread fails, and reports it redacted', async () => {
    const log: string[] = [];
    const threads: string[] = [];
    const reports: string[] = [];
    await syncTaskSource(
      command(),
      async () => log.push('post'),
      async (_id, error) => reports.push(error),
      async (_id, body) => threads.push(body.externalId),
      { fake: () => source(log, 'A') },
    );
    expect(log[0]).toBe('post');
    expect(threads).toEqual(['B']);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain('Could not read comments of 1 task(s); A: thread unreadable');
    expect(reports[0]).not.toContain('abcdefghijklmnop1234');
  });

  const picks = (ids: string[], extra: Record<string, unknown> = {}) =>
    command([], { picked: ids, pickOnly: true, ...extra });
  const fetched = (id: string, updatedAt: string) => ({
    task: {
      externalId: id,
      url: `https://t.test/${id}`,
      title: id,
      description: '',
      status: 'new',
    },
    updatedAt,
  });

  it('reads only the picked items, in batches, and never lists', async () => {
    const log: string[] = [];
    const posts: any[] = [];
    const batches: number[] = [];
    const ids = Array.from({ length: 150 }, (_, i) => `E-${i}`);
    const source: TaskSource = {
      ...fakeSource(log),
      getMany: async (batch) => {
        batches.push(batch.length);
        return [];
      },
    };
    await syncTaskSource(picks(ids), async (_id, x) => posts.push(x), noFail, noComments, {
      fake: () => source,
    });
    expect(batches).toEqual([100, 50]);
    expect(posts.map((x) => x.done)).toEqual([false, true]);
    expect(log).toEqual([]);
  });

  const both = async () =>
    [fetched('old', '2026-12-07T09:00:00Z'), fetched('new', '2026-12-07T11:00:00Z')] as Awaited<
      ReturnType<TaskSource['getMany']>
    >;

  it('reads comments of new picks and of those edited since the last pass', async () => {
    const log: string[] = [];
    const source: TaskSource = { ...fakeSource(log), getMany: both };
    const run = (extra: Record<string, unknown>) => {
      log.length = 0;
      return syncTaskSource(picks(['old', 'new'], extra), async () => {}, noFail, noComments, {
        fake: () => source,
      });
    };
    await run({ pickedSince: '2026-12-07T10:00:00.000Z' });
    expect(log).toEqual(['comments:new']);
    await run({ pickedSince: '2026-12-07T10:00:00.000Z', fresh: ['old'] });
    expect(log).toEqual(['comments:old', 'comments:new']);
  });

  it('reads picks before the filter pages of a filter source, which end the sync', async () => {
    const log: string[] = [];
    const posts: any[] = [];
    const source: TaskSource = { ...fakeSource(log), getMany: both };
    await syncTaskSource(
      command([], { picked: ['old', 'new'], cursor: '0' }),
      async (_id, x) => posts.push(x),
      noFail,
      noComments,
      { fake: () => source },
    );
    expect(posts.map((x) => [x.tasks.length, x.cursor, x.done])).toEqual([
      [2, '0', false],
      [0, '1', true],
    ]);
    expect(log[0]).toBe('list:0');
  });

  it('finishes a pick source with nothing picked without asking the tracker', async () => {
    const posts: any[] = [];
    const source = {
      ...fakeSource([]),
      getMany: async () => {
        throw new Error('no call expected');
      },
    };
    await syncTaskSource(picks([]), async (_id, x) => posts.push(x), noFail, noComments, {
      fake: () => source,
    });
    expect(posts).toMatchObject([{ tasks: [], done: true }]);
  });

  it('re-reads hinted tasks and their threads first, keeping the cursor (#68)', async () => {
    const log: string[] = [];
    const posts: any[] = [];
    const asked: string[][] = [];
    const source: TaskSource = {
      ...fakeSource(log),
      getMany: async (ids) => {
        asked.push(ids);
        return both();
      },
    };
    await syncTaskSource(
      command([], { hinted: ['old', 'new', 'gone'], cursor: '0' }),
      async (_id, x) => posts.push(x),
      noFail,
      async (_id, body) => log.push(`posted:${body.externalId}`),
      { fake: () => source },
    );
    expect(asked).toEqual([['old', 'new', 'gone']]);
    expect(posts.map((x) => [x.tasks.length, x.cursor, x.done])).toEqual([
      [2, '0', false],
      [0, '1', true],
    ]);
    // `gone` was not returned, so its thread is not read.
    expect(log).toEqual(['list:0', 'comments:old', 'posted:old', 'comments:new', 'posted:new']);
  });
});
