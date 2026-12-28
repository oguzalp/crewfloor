/**
 * Linear adapter against GraphQL fixtures; no live Linear calls.
 * The fixtures in tests/fixtures/linear/ are SYNTHETIC and UNRECORDED (each carries a `_synthetic`
 * note): hand-written on 2026-11-25 from Linear's documented GraphQL schema and rate-limit docs,
 * with neutral names and ids. Still to be confirmed by a scrubbed recording with
 * `curl -H "Authorization: $LINEAR_API_KEY" https://api.linear.app/graphql -d @<query>.json`:
 * the authentication error code (bad-key.json), the unknown-project error (not-found-project.json),
 * and that commentCreate accepts a client-chosen id. The unknown `_synthetic`, `priority`, `color`
 * and `lastSyncId` fields prove that extra keys pass.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { linearTaskSource } from '../apps/runner/src/linear';
import { uuidV4From } from '../packages/shared/src/uuid-from';
import { syncTaskSource } from '../apps/runner/src/task-sources';
import { redact } from '../packages/shared/src/index';

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/linear/${name}.json`, import.meta.url), 'utf8'));
const KEY = 'lin_api_FAKEkey0123456789abcdefABCDEFghij';
const DATE = 'Wed, 25 Nov 2026 13:32:06 GMT';
const PROJECT = '9c0e0000-0000-4000-8000-000000000001';
const ISSUE = '1e5e0000-0000-4000-8000-000000000001';
const config = {
  teamKey: 'ENG',
  projectId: PROJECT,
  statusStates: { blocked: 'Blocked', review: 'In Review' },
};

type Reply = { status?: number; headers?: Record<string, string>; body?: unknown } | Error;
type Route = Reply | ((variables: any) => Reply);
let unmatched: string[] = [];
afterEach(() => {
  // A request that no fixture covers fails the test, even if the adapter swallowed it.
  expect(unmatched).toEqual([]);
  unmatched = [];
});

/** A route table `operationName` → reply; every call's operation and variables are logged. */
function fake(routes: Record<string, Route>, sourceConfig: unknown = config) {
  const calls: { op: string; variables: any }[] = [];
  const request = (async (url: string | URL | Request, init?: RequestInit) => {
    expect(String(url)).toBe('https://api.linear.app/graphql');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('authorization')).toBe(KEY);
    const { operationName: op, query, variables } = JSON.parse(String(init?.body));
    expect(query).toContain(op);
    calls.push({ op, variables });
    const route = routes[op];
    if (!route) {
      unmatched.push(op);
      throw new Error(`No fixture for ${op}`);
    }
    const reply = typeof route === 'function' ? route(variables) : route;
    if (reply instanceof Error) throw reply;
    const text = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body ?? null);
    return new Response(text, {
      status: reply.status ?? 200,
      headers: { date: DATE, ...reply.headers },
    });
  }) as typeof fetch;
  return { calls, source: linearTaskSource(sourceConfig, KEY, request) };
}

describe('Linear list', () => {
  it('imports open issues of the team project on the first pass and maps every state', async () => {
    const page = fixture('list-first');
    page.data.issues.nodes[0] = {
      ...page.data.issues.nodes[0],
      title: 'T'.repeat(250),
      description: 'D'.repeat(31000),
    };
    const { source, calls } = fake({ ListIssues: { body: page } });
    const result = await source.list(null);
    expect(calls).toEqual([
      {
        op: 'ListIssues',
        variables: {
          teamKey: 'ENG',
          projectId: PROJECT,
          after: null,
          filter: {
            team: { key: { eq: 'ENG' } },
            project: { id: { eq: PROJECT } },
            state: { type: { nin: ['completed', 'canceled', 'duplicate'] } },
          },
        },
      },
    ]);
    expect(result.tasks[0]).toMatchObject({
      externalId: ISSUE,
      key: 'ENG-1',
      url: 'https://linear.app/example/issue/eng-1/synthetic-issue-1',
    });
    expect(result.tasks[0].title).toHaveLength(200);
    expect(result.tasks[0].description).toHaveLength(30000);
    expect(result.tasks.map((x) => x.status)).toEqual([
      'new', // unstarted
      'in_progress', // started, no name configured
      'review', // started, configured name
      'new', // backlog
      'new', // triage
    ]);
    expect(result.tasks[4]).toMatchObject({ title: 'ENG-5', description: '' });
    expect(result.done).toBe(true);
    const since = new Date(Date.parse(new Date(DATE).toISOString()) - 60_000).toISOString();
    expect(JSON.parse(result.cursor!)).toEqual({
      since,
      after: null,
      passStart: null,
      priorities: true,
    });
  });

  it('#219: marks other started states as inferred once in progress has a chosen state', async () => {
    const page = fixture('list-first');
    const started = page.data.issues.nodes[1];
    page.data.issues.nodes = ['In Progress', 'In Testing'].map((name) => ({
      ...started,
      state: { ...started.state, name, type: 'started' },
    }));
    const statuses = async (statusStates: object) =>
      (
        await fake({ ListIssues: { body: page } }, { ...config, statusStates }).source.list(null)
      ).tasks.map((x) => [x.status, x.statusInferred ?? false]);
    expect(await statuses({ in_progress: 'In Progress' })).toEqual([
      ['in_progress', false],
      ['in_progress', true],
    ]);
    expect(await statuses({})).toEqual([
      ['in_progress', false],
      ['in_progress', false],
    ]);
  });

  it('maps incoming blocks relations to blockedBy and ignores other relation types', async () => {
    const page = fixture('list-first');
    const blocker = '1e5e0000-0000-4000-8000-000000000009';
    page.data.issues.nodes[0].inverseRelations = {
      nodes: [
        { type: 'blocks', issue: { id: blocker } },
        { type: 'related', issue: { id: randomUUID() } },
      ],
    };
    const { source } = fake({ ListIssues: { body: page } });
    const result = await source.list(null);
    expect(result.tasks[0].blockedBy).toEqual([blocker]);
    // Older fixtures carry no relations: no blockers, and the description is not parsed.
    expect(result.tasks[1].blockedBy).toEqual([]);
  });

  it('pages on hasNextPage, keeps the pass start, and re-reads all states since', async () => {
    const more = fixture('list-first');
    more.data.issues.pageInfo = { hasNextPage: true, endCursor: 'page-1-end' };
    // A full page, built from one fixture node with new ids.
    const node = more.data.issues.nodes[0];
    more.data.issues.nodes = Array.from({ length: 100 }, (_, i) => ({
      ...node,
      id: randomUUID(),
      identifier: `ENG-${i}`,
    }));
    const passStart = new Date(DATE).toISOString();
    const since = new Date(Date.parse(passStart) - 60_000).toISOString();
    const { source, calls } = fake({
      ListIssues: (v) =>
        v.filter.updatedAt
          ? { body: fixture('list-since') }
          : v.after === null
            ? { body: more }
            : { body: fixture('list-first'), headers: { date: 'Wed, 25 Nov 2026 14:00:00 GMT' } },
    });
    const first = await source.list(null);
    expect(first.tasks).toHaveLength(100);
    expect(first.done).toBe(false);
    expect(JSON.parse(first.cursor!)).toEqual({ since: null, after: 'page-1-end', passStart });
    const end = await source.list(first.cursor);
    expect(calls[1].variables.after).toBe('page-1-end');
    expect(end.done).toBe(true);
    expect(JSON.parse(end.cursor!)).toEqual({
      since,
      after: null,
      passStart: null,
      priorities: true,
    });
    const next = await source.list(end.cursor);
    expect(calls[2].variables.filter).toEqual({
      team: { key: { eq: 'ENG' } },
      project: { id: { eq: PROJECT } },
      updatedAt: { gte: since },
    });
    expect(next.tasks.map((x) => x.status)).toEqual(['done', 'done', 'done', 'blocked']);
  });

  it('#227: maps every priority, and none when Linear sends no number', async () => {
    const page = fixture('list-first');
    page.data.issues.nodes.forEach((node: any, i: number) => (node.priority = i));
    const { source } = fake({ ListIssues: { body: page } });
    expect((await source.list(null)).tasks.map((x) => x.priority)).toEqual([
      'none',
      'urgent',
      'high',
      'medium',
      'low',
    ]);
    delete page.data.issues.nodes[0].priority;
    expect((await source.list(null)).tasks[0].priority).toBeUndefined();
  });

  it('#227: a cursor from before priorities re-reads open issues once, for their priority only', async () => {
    const since = '2026-11-25T10:00:00.000Z';
    const page = fixture('list-first');
    page.data.issues.nodes.forEach((node: any, i: number) => {
      node.updatedAt = i ? '2026-11-20T10:00:00.000Z' : '2026-11-25T11:00:00.000Z';
    });
    const { source, calls } = fake({ ListIssues: { body: page } });
    const upgraded = await source.list(JSON.stringify({ since, after: null, passStart: null }));
    expect(calls[0].variables.filter.or).toEqual([
      { updatedAt: { gte: since } },
      { state: { type: { nin: ['completed', 'canceled', 'duplicate'] } } },
    ]);
    expect(upgraded.tasks.map((x) => x.priorityOnly ?? false)).toEqual([
      false,
      true,
      true,
      true,
      true,
    ]);
    await source.list(upgraded.cursor);
    expect(calls[1].variables.filter.or).toBeUndefined();
    expect(calls[1].variables.filter.updatedAt).toBeDefined();
  });

  it('leaves out excluded labels and states on the first pass and in search, and maps labels (#24)', async () => {
    const page = fixture('list-first');
    page.data.issues.nodes[0] = {
      ...page.data.issues.nodes[0],
      labels: { nodes: [{ name: 'ai' }, { name: 'ui' }] },
    };
    const { source, calls } = fake(
      {
        ListIssues: { body: page },
        FindIssues: {
          body: {
            data: { issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } },
          },
        },
      },
      {
        ...config,
        labels: ['ai'],
        excludeLabels: ['manual', 'needs-scoping'],
        excludeStates: ['Backlog'],
      },
    );
    const result = await source.list(null);
    const excluded = [
      { labels: { every: { name: { nin: ['manual', 'needs-scoping'] } } } },
      { state: { name: { nin: ['Backlog'] } } },
    ];
    expect(calls[0].variables.filter.and).toEqual([
      { labels: { some: { name: { eq: 'ai' } } } },
      ...excluded,
    ]);
    expect(result.tasks[0].labels).toEqual(['ai', 'ui']);
    expect(result.tasks[1].labels).toEqual([]);
    // Later passes read every updated issue; those outside the filter only update known tasks.
    const later = await source.list(result.cursor);
    expect(calls[1].variables.filter.and).toBeUndefined();
    expect(calls[1].variables.filter.updatedAt).toBeDefined();
    expect(later.tasks.map((x) => x.updateOnly ?? false)).toEqual([false, true, true, true, true]);
    await source.search('retry', null);
    expect(calls[2].variables.filter.and).toEqual(excluded);
  });

  it('marks an issue that left the excluded-states filter as update-only on a later pass', async () => {
    const { source, calls } = fake(
      { ListIssues: { body: fixture('list-first') } },
      { ...config, excludeStates: ['In Progress', 'In Review', 'Backlog', 'Triage'] },
    );
    const first = await source.list(null);
    expect(calls[0].variables.filter.and).toEqual([
      { state: { name: { nin: ['In Progress', 'In Review', 'Backlog', 'Triage'] } } },
    ]);
    const later = await source.list(first.cursor);
    expect(calls[1].variables.filter.and).toBeUndefined();
    // Todo matches; In Progress, In Review, Backlog and Triage still reach Crewfloor, update-only.
    expect(later.tasks.map((x) => [x.status, x.updateOnly ?? false])).toEqual([
      ['new', false],
      ['in_progress', true],
      ['review', true],
      ['new', true],
      ['new', true],
    ]);
  });

  it('restarts the pass from a garbage cursor', async () => {
    const { source, calls } = fake({ ListIssues: { body: fixture('list-first') } });
    await source.list('not json');
    await source.list('{"since":"yesterday"}');
    expect(calls.map((x) => x.variables.filter.state)).toEqual([
      { type: { nin: ['completed', 'canceled', 'duplicate'] } },
      { type: { nin: ['completed', 'canceled', 'duplicate'] } },
    ]);
  });

  it('names an unknown team or project instead of importing nothing', async () => {
    const empty = fixture('list-first');
    empty.data.teams.nodes = [];
    await expect(fake({ ListIssues: { body: empty } }).source.list(null)).rejects.toThrow(
      'Linear team ENG was not found',
    );
    await expect(
      fake({ ListIssues: { body: fixture('not-found-project') } }).source.list(null),
    ).rejects.toThrow(/^Linear ListIssues: Entity not found: Project$/);
  });
});

describe('Linear updateStatus', () => {
  const statesOf = (stateName: string) => {
    const body = fixture('issue-states');
    const [issue] = body.data.issues.nodes;
    issue.state = issue.team.states.nodes.find((x: any) => x.name === stateName);
    return { body };
  };
  const moved = (
    from: string,
    status: Parameters<ReturnType<typeof fake>['source']['updateStatus']>[1],
    sourceConfig?: unknown,
  ) => {
    const stateIds: string[] = [];
    const { source, calls } = fake(
      {
        IssueStates: (v) => (expect(v).toEqual({ id: ISSUE }), statesOf(from)),
        UpdateIssueState: (v) => (stateIds.push(v.stateId), { body: fixture('issue-update') }),
      },
      sourceConfig,
    );
    return source.updateStatus(ISSUE, status).then(() => ({ stateIds, calls }));
  };
  const id = (n: number) => `5a7e0000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;

  it('moves to the lowest-position state of the target type', async () => {
    expect((await moved('Todo', 'done')).stateIds).toEqual([id(7)]); // Done (1), not Shipped (3)
    expect((await moved('Todo', 'in_progress')).stateIds).toEqual([id(3)]);
    expect((await moved('Done', 'new')).stateIds).toEqual([id(2)]); // unstarted before backlog
  });

  it('moves to a configured state name and refuses a missing one', async () => {
    expect((await moved('Todo', 'review')).stateIds).toEqual([id(4)]);
    expect((await moved('In Progress', 'blocked')).stateIds).toEqual([id(5)]);
    await expect(
      moved('Todo', 'review', { ...config, statusStates: { review: 'QA' } }),
    ).rejects.toThrow('Linear team ENG has no state "QA"');
  });

  it('makes no issueUpdate call when the status already maps', async () => {
    for (const [from, status] of [
      ['Todo', 'new'],
      ['Canceled', 'done'],
      ['In Review', 'review'],
    ] as const)
      expect((await moved(from, status)).calls.map((x) => x.op)).toEqual(['IssueStates']);
    // No name for review: an issue already in a started state stays where it is.
    const unnamed = await moved('In Progress', 'review', { ...config, statusStates: {} });
    expect(unnamed.stateIds).toEqual([]);
  });

  it('refuses a missing issue and an unsuccessful update', async () => {
    const empty = { body: { data: { issues: { nodes: [] } } } };
    await expect(fake({ IssueStates: empty }).source.updateStatus(ISSUE, 'done')).rejects.toThrow(
      `Linear issue ${ISSUE} was not found`,
    );
    const refused = fake({
      IssueStates: statesOf('Todo'),
      UpdateIssueState: { body: { data: { issueUpdate: { success: false } } } },
    });
    await expect(refused.source.updateStatus(ISSUE, 'done')).rejects.toThrow('did not update');
  });
});

describe('Linear updateFields (#94)', () => {
  const labelsReply = {
    body: {
      data: {
        issues: {
          nodes: [
            {
              id: ISSUE,
              labels: {
                nodes: [
                  { id: 'l-bug', name: 'Bug' },
                  { id: 'l-ready', name: 'ready' },
                ],
              },
              team: { id: 'team-1', labels: { nodes: [{ id: 'l-manual', name: 'Manual' }] } },
            },
          ],
        },
        issueLabels: { nodes: [{ id: 'l-ws', name: 'Workspace' }] },
      },
    },
  };
  const ok = { body: { data: { issueUpdate: { success: true } } } };

  it('maps label names to ids, creates a missing label in the team, keeps filter labels', async () => {
    const updates: any[] = [];
    const created: any[] = [];
    const { source } = fake(
      {
        IssueLabels: labelsReply,
        CreateLabel: (v) => (
          created.push(v.input),
          { body: { data: { issueLabelCreate: { success: true, issueLabel: { id: 'l-new' } } } } }
        ),
        UpdateIssue: (v) => (updates.push(v), ok),
      },
      { ...config, labels: ['ready'] },
    );
    await source.updateFields(ISSUE, {
      title: 'T',
      addLabels: ['manual', 'Brand new'],
      removeLabels: ['Bug', 'ready'],
    });
    expect(created).toEqual([{ name: 'Brand new', teamId: 'team-1' }]);
    expect(updates).toEqual([
      { id: ISSUE, input: { title: 'T', labelIds: ['l-ready', 'l-manual', 'l-new'] } },
    ]);
  });

  it('sends only title and description without a label change, and fails on success false', async () => {
    const updates: any[] = [];
    const { source, calls } = fake({ UpdateIssue: (v) => (updates.push(v), ok) });
    await source.updateFields(ISSUE, { description: 'D', addLabels: [], removeLabels: [] });
    expect(updates).toEqual([{ id: ISSUE, input: { description: 'D' } }]);
    expect(calls.map((c) => c.op)).toEqual(['UpdateIssue']);
    const refused = fake({ UpdateIssue: { body: { data: { issueUpdate: { success: false } } } } });
    await expect(
      refused.source.updateFields(ISSUE, { title: 'x', addLabels: [], removeLabels: [] }),
    ).rejects.toThrow('did not update');
  });
});

describe('Linear comment', () => {
  it('derives a stable v4-shaped id per issue and key', () => {
    const a = uuidV4From(`${ISSUE}:run:1:result`);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuidV4From(`${ISSUE}:run:1:result`)).toBe(a);
    expect(uuidV4From(`${ISSUE}:run:2:result`)).not.toBe(a);
  });

  it('posts with the derived id, and not at all when that id exists', async () => {
    const commentId = uuidV4From(`${ISSUE}:run:1:result`);
    const created: unknown[] = [];
    const { source } = fake({
      FindComment: (v) => (
        expect(v).toEqual({ id: commentId }),
        { body: fixture('comment-empty') }
      ),
      CreateComment: (v) => (created.push(v.input), { body: fixture('comment-create') }),
    });
    await source.comment(ISSUE, 'Done', 'run:1:result');
    expect(created).toEqual([{ id: commentId, issueId: ISSUE, body: 'Done' }]);
    const found = fake({ FindComment: { body: fixture('comment-found') } });
    await found.source.comment(ISSUE, 'Done', 'run:1:result');
    expect(found.calls.map((x) => x.op)).toEqual(['FindComment']);
  });

  it('does not post again after a lost reply', async () => {
    const stored = new Set<string>();
    const { source, calls } = fake({
      FindComment: (v) => ({
        body: { data: { comments: { nodes: stored.has(v.id) ? [{ id: v.id }] : [] } } },
      }),
      // Linear stores the comment, but the reply never reaches the runner.
      CreateComment: (v) => (stored.add(v.input.id), new Error('socket hang up')),
    });
    await expect(source.comment(ISSUE, 'Done', 'k')).rejects.toThrow('socket hang up');
    await source.comment(ISSUE, 'Done', 'k');
    expect(calls.filter((x) => x.op === 'CreateComment')).toHaveLength(1);
  });

  it('adds a link as an attachment, and fails when Linear refuses it', async () => {
    const url = 'https://github.com/o/r/pull/1';
    const sent: unknown[] = [];
    const reply = (success: boolean) => ({ body: { data: { attachmentCreate: { success } } } });
    const added = fake({ CreateAttachment: (v) => (sent.push(v.input), reply(true)) });
    await added.source.link(ISSUE, url, 'Pull request #1', 'k');
    expect(sent).toEqual([{ issueId: ISSUE, url, title: 'Pull request #1' }]);
    expect(added.calls.map((x) => x.op)).toEqual(['CreateAttachment']);
    const refused = fake({ CreateAttachment: reply(false) });
    await expect(refused.source.link(ISSUE, url, 'PR', 'k')).rejects.toThrow(
      'did not add the link',
    );
  });

  it('get maps the issue and returns null when it is missing', async () => {
    const [node] = fixture('list-first').data.issues.nodes;
    const { source } = fake({
      GetIssue: (v) => ({ body: { data: { issues: { nodes: v.id === ISSUE ? [node] : [] } } } }),
    });
    expect(await source.get(ISSUE)).toMatchObject({ externalId: ISSUE, status: 'new' });
    expect(await source.get(randomUUID())).toBeNull();
  });
});

describe('Linear failures', () => {
  const failure = async (reply: Reply) => {
    const { source } = fake({ ListIssues: reply });
    const error = await source.list(null).then(
      () => null,
      (e: Error) => e.message,
    );
    expect(error).not.toContain(KEY);
    expect(error).not.toContain('\n');
    return error;
  };

  it('names each cause in one line without the key', async () => {
    expect(await failure({ status: 400, body: fixture('bad-key') })).toBe(
      'Linear rejected the API key',
    );
    expect(await failure({ status: 401, body: '' })).toBe('Linear rejected the API key');
    expect(
      await failure({
        status: 429,
        headers: { 'retry-after': '30' },
        body: fixture('rate-limited'),
      }),
    ).toMatch(/^Linear rate limit reached; retry after \d{4}-/);
    expect(
      await failure({
        headers: { 'x-ratelimit-requests-reset': '1795616949000' },
        body: fixture('rate-limited'),
      }),
    ).toBe(`Linear rate limit reached; retry after ${new Date(1795616949000).toISOString()}`);
    expect(await failure({ status: 400, body: { errors: [{ message: 'Bad\nfilter' }] } })).toBe(
      'Linear ListIssues: Bad filter',
    );
    expect(await failure({ status: 502, body: '<html>' })).toBe('Linear 502 for ListIssues');
    expect(await failure({ body: '<html>' })).toBe('Linear sent invalid JSON for ListIssues');
    expect(await failure({ body: { data: { teams: { nodes: [] } } } })).toMatch(
      /^Linear sent an unexpected ListIssues reply: data\.issues /,
    );
    expect(
      await failure(new DOMException('The operation was aborted due to timeout', 'TimeoutError')),
    ).toBe('Linear did not answer ListIssues within 30 s');
  });

  it('refuses a missing key and a bad config before any request', () => {
    expect(() => linearTaskSource(config, undefined)).toThrow('Linear API key is missing');
    expect(() => linearTaskSource({ ...config, projectId: 'eng-roadmap' }, KEY)).toThrow(
      'Use the Linear project UUID',
    );
    expect(() => linearTaskSource({ ...config, teamKey: 'ENG-1' }, KEY)).toThrow(
      'Use a Linear team key',
    );
  });

  it('redacts a Linear key that a tracker echoes back', () => {
    expect(redact(`echo ${KEY} end`)).toBe('echo [REDACTED] end');
  });

  it('reports an unset env var through the real factory without calling Linear', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const failures: string[] = [];
    await syncTaskSource(
      {
        sourceId: randomUUID(),
        kind: 'linear',
        config,
        connection: { name: 'Linear', credentialRef: 'CREWFLOOR_TEST_UNSET_LINEAR_API_KEY' },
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
    expect(failures).toEqual(['Connection "Linear" is not configured on this host']);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

// Synthetic comment pages (not recorded), shaped like `issue(id:) { comments }`.
describe('Linear listComments', () => {
  const at = (n: number) => new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString();
  const node = (n: number) => ({
    id: `c0${n}`,
    body: `Comment ${n}`,
    createdAt: at(n),
    updatedAt: at(n),
    user: { name: 'ada', displayName: 'Ada' },
  });
  const reply = (nodes: unknown[], endCursor: string | null) => ({
    body: {
      data: {
        issue: {
          comments: { nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } },
        },
      },
    },
  });

  it('pages with `after` and keeps the newest 100 whatever order Linear sends', async () => {
    const range = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => node(to - i));
    const { source, calls } = fake({
      IssueComments: ({ after }) =>
        after ? reply(range(1, 30), null) : reply(range(31, 130), 'cursor-1'),
    });
    const thread = await source.listComments(ISSUE);
    expect(calls.map((c) => c.variables)).toEqual([
      { id: ISSUE, after: null },
      { id: ISSUE, after: 'cursor-1' },
    ]);
    expect(thread.truncated).toBe(true);
    expect(thread.comments).toHaveLength(100);
    expect(thread.comments[0].id).toBe('c031');
    expect(thread.comments.at(-1)).toMatchObject({ id: 'c0130', author: 'Ada', origin: 'tracker' });
  });

  it('reads a short thread whole; an author-less comment is named Linear', async () => {
    const { source } = fake({
      IssueComments: reply(
        [
          { ...node(1), user: null },
          { ...node(2), updatedAt: at(5) },
        ],
        null,
      ),
    });
    const thread = await source.listComments(ISSUE);
    expect(thread.truncated).toBe(false);
    expect(thread.comments.map((c) => [c.author, c.updatedAt])).toEqual([
      ['Linear', at(1)],
      ['Ada', at(5)],
    ]);
  });

  it('gives its own comment the id the API recognises from the outbox key', () => {
    expect(uuidV4From(`${ISSUE}:run:1:result`)).toMatch(/^[0-9a-f-]{36}$/);
  });
});
