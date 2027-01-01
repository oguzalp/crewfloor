/** Discovery and preview for the Add tracker wizard (#221); synthetic replies, no live calls. */
import { describe, expect, it } from 'vitest';
import { runTrackerQuery } from '../apps/runner/src/tracker-query';
import { trackerDiscoverSchema } from '../packages/shared/src/index';

const KEY = 'crewfloor-test-sentinel-7Hq2';
process.env.CREWFLOOR_TEST_TRACKER = KEY;
const connection = { name: 'Tracker', credentialRef: 'CREWFLOOR_TEST_TRACKER' };
const jira = { site: 'acme.atlassian.net', email: 'dev@example.com' };

/** Replies by URL substring, first match wins; every request is logged. */
function fake(routes: [string, unknown, number?][]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const request = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    const route = routes.find(([part]) => String(url).includes(part));
    if (!route) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(route[1]), { status: route[2] ?? 200 });
  }) as typeof fetch;
  return { calls, request };
}
const ask = (query: object, routes: [string, unknown, number?][]) => {
  const { calls, request } = fake(routes);
  return runTrackerQuery({ connection, query }, request).then((result) => ({ result, calls }));
};
const discover = (kind: string, what: string, routes: [string, unknown][], parent?: string) =>
  ask({ op: 'discover', kind, what, parent, ...(kind === 'jira' ? { jira } : {}) }, routes);

describe('tracker discovery', () => {
  it('lists GitHub repositories and milestones with config values as ids', async () => {
    const repos = await discover('github', 'repos', [['/user/repos', [{ full_name: 'o/r' }]]]);
    expect(repos.result.items).toEqual([{ id: 'o/r', name: 'o/r' }]);
    expect(repos.calls[0].init.redirect).toBe('manual');
    const miles = await discover(
      'github',
      'milestones',
      [['/milestones', [{ number: 4, title: 'F3' }]]],
      'o/r',
    );
    expect(miles.result.items).toEqual([{ id: '4', name: 'F3' }]);
  });

  it('lists GitHub issue statuses only where GitHub shows them', async () => {
    const states = async (rows: object[]) =>
      (await discover('github', 'states', [['/issues', rows]], 'o/r')).result.items;
    expect(await states([{ status: null }, { status: { name: 'Backlog' } }])).toEqual([
      { id: 'In progress', name: 'In progress' },
      { id: 'In review', name: 'In review' },
    ]);
    expect(await states([{ title: 'x' }, { status: null }])).toEqual([]);
  });

  it('refuses a GitHub parent that would change the path', async () => {
    const { result, calls } = await discover('github', 'labels', [], 'o/..');
    expect(result.error).toMatch(/Use a repository/);
    expect(calls).toEqual([]);
  });

  it('lists Linear teams by key and states with their type', async () => {
    const page = { pageInfo: { hasNextPage: false } };
    const teams = await discover('linear', 'teams', [
      ['linear', { data: { teams: { nodes: [{ id: '1', key: 'ENG', name: 'Eng' }], ...page } } }],
    ]);
    expect(teams.result.items).toEqual([{ id: 'ENG', name: 'Eng' }]);
    const states = await discover(
      'linear',
      'states',
      [
        [
          'linear',
          { data: { workflowStates: { nodes: [{ id: '2', name: 'Doing', type: 'started' }] } } },
        ],
      ],
      'ENG',
    );
    expect(states.result.items).toEqual([
      { id: 'Doing', name: 'Doing', extra: { type: 'started' } },
    ]);
  });

  it('lists each Jira status once with its category', async () => {
    const status = { name: 'Done', statusCategory: { key: 'done' } };
    const { result } = await discover(
      'jira',
      'statuses',
      [['/project/ENG/statuses', [{ statuses: [status] }, { statuses: [status] }]]],
      'ENG',
    );
    expect(result.items).toEqual([{ id: 'Done', name: 'Done', extra: { type: 'done' } }]);
  });

  it('lists Asana projects per workspace and tags of the project workspace', async () => {
    const projects = await discover('asana', 'projects', [
      ['/workspaces', { data: [{ gid: '1', name: 'W' }] }],
      ['/projects?workspace=1', { data: [{ gid: '9', name: 'Launch' }] }],
    ]);
    expect(projects.result.items).toEqual([{ id: '9', name: 'Launch' }]);
    const tags = await discover(
      'asana',
      'tags',
      [
        ['/projects/9', { data: { workspace: { gid: '1' } } }],
        ['/tags?workspace=1', { data: [{ gid: '3', name: 'ai' }] }],
      ],
      '9',
    );
    expect(tags.result.items).toEqual([{ id: 'ai', name: 'ai' }]);
  });

  it('lists Notion choice properties with their options', async () => {
    const { result } = await discover(
      'notion',
      'properties',
      [
        [
          '/databases/db',
          {
            properties: {
              Name: { type: 'title' },
              Status: { type: 'status', status: { options: [{ name: 'Doing' }] } },
            },
          },
        ],
      ],
      'db',
    );
    expect(result.items).toEqual([
      { id: 'Status', name: 'Status', extra: { type: 'status', options: ['Doing'] } },
    ]);
  });

  it('reports a refused key in one line without the key', async () => {
    const { result } = await ask({ op: 'discover', kind: 'github', what: 'repos' }, [
      ['/user/repos', { message: KEY }, 401],
    ]);
    expect(result).toEqual({ error: 'GitHub answered HTTP 401 for repos' });
  });

  it('rejects a list the tracker lacks, a missing parent and Jira without an account', () => {
    const base = { connectionId: '00000000-0000-4000-8000-000000000000' };
    for (const query of [
      { kind: 'jira', what: 'labels', jira },
      { kind: 'github', what: 'labels' },
      { kind: 'jira', what: 'projects' },
    ])
      expect(trackerDiscoverSchema.safeParse({ ...base, ...query }).success).toBe(false);
  });
});

describe('tracker preview', () => {
  const issue = (n: number) => ({
    number: n,
    title: `Issue ${n}`,
    state: 'open',
    html_url: `https://github.com/o/r/issues/${n}`,
    updated_at: '2026-12-07T00:00:00Z',
    labels: [{ name: 'ai' }],
  });

  it('returns the first 20 tasks of the first sync pass, without descriptions', async () => {
    const rows = Array.from({ length: 25 }, (_, i) => issue(i + 1));
    const { result, calls } = await ask(
      { op: 'preview', kind: 'github', config: { owner: 'o', repo: 'r', labels: ['ai'] } },
      [['/repos/o/r/issues', rows]],
    );
    expect(result.tasks).toHaveLength(20);
    expect(result.tasks![0]).toEqual({
      externalId: '1',
      url: 'https://github.com/o/r/issues/1',
      title: 'Issue 1',
      status: 'new',
    });
    expect(result.truncated).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('asks Linear for issues that carry every filter label', async () => {
    const config = {
      teamKey: 'ENG',
      projectId: '9c0e0000-0000-4000-8000-000000000001',
      labels: ['ai', 'api'],
    };
    const { calls } = await ask({ op: 'preview', kind: 'linear', config }, []);
    const { filter } = JSON.parse(String(calls[0].init.body)).variables;
    expect(filter.and).toEqual(
      ['ai', 'api'].map((name) => ({ labels: { some: { name: { eq: name } } } })),
    );
  });

  it('reads no Notion page bodies', async () => {
    const page = {
      id: 'p1',
      url: 'https://notion.so/p1',
      properties: { Name: { type: 'title', title: [{ plain_text: 'Page' }] } },
    };
    const { result, calls } = await ask(
      { op: 'preview', kind: 'notion', config: { databaseId: 'a'.repeat(32) } },
      [['/query', { results: [page], has_more: false }]],
    );
    expect(result.tasks).toEqual([
      { externalId: 'p1', url: 'https://notion.so/p1', title: 'Page', status: 'new' },
    ]);
    expect(calls).toHaveLength(1);
  });
});
