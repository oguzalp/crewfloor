/** `search` and `getMany` of the five adapters against hand-written replies; no live calls (#222). */
import { describe, expect, it } from 'vitest';
import { asanaTaskSource } from '../apps/runner/src/asana';
import { githubTaskSource } from '../apps/runner/src/github';
import { jiraTaskSource } from '../apps/runner/src/jira';
import { linearTaskSource } from '../apps/runner/src/linear';
import { notionTaskSource } from '../apps/runner/src/notion';
import { runTrackerQuery } from '../apps/runner/src/tracker-query';

type Call = { method: string; url: URL; body: any };
function fake(reply: (call: Call) => unknown) {
  const calls: Call[] = [];
  const request = (async (input: string | URL | Request, init?: RequestInit) => {
    const call = {
      method: init?.method ?? 'GET',
      url: new URL(String(input)),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    const body = reply(call);
    return new Response(JSON.stringify(body ?? null), { status: body === 404 ? 404 : 200 });
  }) as typeof fetch;
  return { calls, request };
}
const AT = '2026-12-07T10:00:00.000Z';

describe('GitHub pick', () => {
  const issue = (n: number, repo = 'o/r', extra = {}) => ({
    number: n,
    title: `Issue ${n}`,
    state: 'open',
    html_url: `https://github.com/${repo}/issues/${n}`,
    updated_at: AT,
    labels: [],
    ...extra,
  });
  const config = { owner: 'o', repo: 'r' };

  it('searches this repository only, whatever the query says', async () => {
    const { calls, request } = fake(() => ({
      total_count: 120,
      items: [...Array.from({ length: 49 }, (_, i) => issue(i + 1)), issue(7, 'other/repo')],
    }));
    const page = await githubTaskSource(config, 't', request).search('Bug repo:other/repo', null);
    expect(calls[0].url.searchParams.get('q')).toBe('repo:o/r is:issue bug repo other/repo');
    expect(page.tasks).toHaveLength(49);
    expect(page).toMatchObject({ cursor: '2', done: false });
  });

  it('fetches picks, leaving out the gone, the transferred, pull requests and non-ids', async () => {
    const replies: Record<string, unknown> = {
      1: issue(1),
      2: 404,
      3: issue(9, 'other/repo'),
      4: issue(4, 'o/r', { pull_request: {} }),
    };
    const { calls, request } = fake(({ url }) => replies[url.pathname.split('/').at(-1)!]);
    const found = await githubTaskSource(config, 't', request).getMany(['1', '2', '3', '4', 'x']);
    expect(found.map((x) => [x.task.externalId, x.updatedAt])).toEqual([['1', AT]]);
    expect(calls).toHaveLength(4);
  });
});

describe('Linear pick', () => {
  const id = '0b0f7c8e-1111-4222-8333-444455556666';
  const config = { teamKey: 'ENG', projectId: id };
  const node = {
    id,
    identifier: 'ENG-12',
    title: 'Fix',
    description: null,
    url: 'https://linear.app/x/issue/ENG-12',
    updatedAt: AT,
    state: { id: 's', name: 'Todo', type: 'unstarted', position: 1 },
  };
  const reply = () => ({
    data: { issues: { nodes: [node], pageInfo: { hasNextPage: false, endCursor: 'c' } } },
  });

  it('filters search and picks to the team and project', async () => {
    const { calls, request } = fake(reply);
    const source = linearTaskSource(config, 'k', request);
    expect(await source.search('ENG-12', null)).toMatchObject({ cursor: null, done: true });
    expect(calls[0].body.variables.filter.or).toContainEqual({ number: { eq: 12 } });
    expect((await source.getMany([id, 'nope']))[0].updatedAt).toBe(AT);
    expect(calls[1].body.variables.filter).toEqual({
      team: { key: { eq: 'ENG' } },
      project: { id: { eq: id } },
      id: { in: [id] },
    });
    expect(await source.getMany(['nope'])).toEqual([]);
    expect(calls).toHaveLength(2);
  });
});

describe('Jira pick', () => {
  const config = { site: 'example.atlassian.net', email: 'a@example.com', projectKey: 'ENG' };
  const issue = (id: string, project: string) => ({
    id,
    key: `${project}-${id}`,
    fields: {
      summary: 'Fix',
      status: { name: 'To Do', statusCategory: { key: 'new' } },
      updated: '2026-12-07T11:00:00.000+0100',
      project: { key: project },
    },
  });

  it('searches words only and bulk-fetches picks of its project', async () => {
    const { calls, request } = fake(({ method }) =>
      method === 'GET'
        ? { issues: [], nextPageToken: 'n' }
        : { issues: [issue('1', 'ENG'), issue('2', 'OPS')] },
    );
    const source = jiraTaskSource(config, 't', request);
    expect(await source.search('a" OR project != "x', null)).toMatchObject({ cursor: 'n' });
    expect(calls[0].url.searchParams.get('jql')).toBe(
      'project = "ENG" AND text ~ "a  OR project     x" ORDER BY updated DESC',
    );
    const found = await source.getMany(['1', '2']);
    expect(found.map((x) => [x.task.externalId, x.updatedAt])).toEqual([['1', AT]]);
    expect(calls[1].url.pathname).toBe('/rest/api/3/issue/bulkfetch');
  });
});

describe('Asana pick', () => {
  const task = (gid: string, name: string, project = '100') => ({
    gid,
    name,
    completed: false,
    modified_at: AT,
    permalink_url: `https://app.asana.com/0/${project}/${gid}`,
    memberships: [{ project: { gid: project } }],
  });

  it('matches titles here, reading on until a page holds one', async () => {
    const { calls, request } = fake(({ url }) =>
      url.searchParams.get('offset')
        ? { data: [task('2', 'Login BUG')], next_page: null }
        : { data: [task('1', 'Docs')], next_page: { offset: 'o' } },
    );
    const page = await asanaTaskSource({ projectGid: '100' }, 't', request).search('bug', null);
    expect(page.tasks.map((t) => t.externalId)).toEqual(['2']);
    expect(page).toMatchObject({ cursor: null, done: true });
    expect(calls).toHaveLength(2);
  });

  it('keeps only picks that are in the project', async () => {
    const { request } = fake(({ url }) =>
      url.pathname.endsWith('/1') ? { data: task('1', 'a') } : { data: task('2', 'b', '999') },
    );
    const found = await asanaTaskSource({ projectGid: '100' }, 't', request).getMany(['1', '2']);
    expect(found.map((x) => x.task.externalId)).toEqual(['1']);
  });
});

describe('Notion pick', () => {
  const database = 'a'.repeat(32);
  const page = (id: string, parent = database) => ({
    id,
    url: `https://www.notion.so/${id}`,
    last_edited_time: AT,
    parent: { database_id: parent },
    properties: { Name: { type: 'title', title: [{ plain_text: 'Fix' }] } },
  });
  const mine = '1'.repeat(32);
  const other = '2'.repeat(32);

  it('searches titles and keeps only picks of the database', async () => {
    const { calls, request } = fake(({ url }) => {
      if (url.pathname.endsWith('/query')) return { results: [page(mine)], has_more: false };
      if (url.pathname.endsWith('/children')) return { results: [] };
      return url.pathname.endsWith(mine) ? page(mine) : page(other, 'b'.repeat(32));
    });
    const source = notionTaskSource({ databaseId: database }, 't', request);
    expect((await source.search('fix', null)).tasks).toHaveLength(1);
    expect(calls[0].body.filter).toEqual({ property: 'title', title: { contains: 'fix' } });
    const found = await source.getMany([mine, other, '../x']);
    expect(found.map((x) => x.task.externalId)).toEqual([mine]);
  });
});

describe('link lookup', () => {
  const connection = { name: 'Q', credentialRef: 'CREWFLOOR_PICK_TEST' };
  const node = (n: number) => ({
    id: `0b0f7c8e-1111-4222-8333-44445555000${n}`,
    identifier: `ENG-${n}`,
    title: `Mentions ENG-1 (${n})`,
    description: null,
    url: `https://linear.app/x/issue/ENG-${n}/title`,
    updatedAt: AT,
    state: { id: 's', name: 'Todo', type: 'unstarted', position: 1 },
  });

  it('picks the Linear issue with that key out of the search hits', async () => {
    process.env.CREWFLOOR_PICK_TEST = 'k';
    const { request } = fake(() => ({
      data: {
        issues: { nodes: [node(2), node(1)], pageInfo: { hasNextPage: false, endCursor: null } },
      },
    }));
    const config = { teamKey: 'ENG', projectId: '0b0f7c8e-1111-4222-8333-444455556666' };
    const result = await runTrackerQuery(
      { connection, query: { op: 'lookup', kind: 'linear', config, ref: 'ENG-1' } },
      request,
    );
    expect(result.tasks?.map((t) => t.url)).toEqual(['https://linear.app/x/issue/ENG-1/title']);
    delete process.env.CREWFLOOR_PICK_TEST;
  });
});
