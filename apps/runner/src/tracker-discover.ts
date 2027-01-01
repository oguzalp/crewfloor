import { z } from 'zod';
import { DISCOVER_LIMIT, type DiscoveredItem } from '@crewfloor/shared';
import { API as GITHUB } from './github.js';
import { jiraAccess } from './jira-access.js';
import { API as LINEAR } from './linear.js';
import { VERSION as NOTION_VERSION } from './notion.js';
import { asana, notion } from './tracker-discover-pages.js';
import { item, named, PAGES, type Found, type Get, type Query } from './tracker-discover-base.js';
import { parseReply, safeJson, send } from './tracker-http.js';

/** Lists what a connection can see, for the Add tracker wizard (#221). Reads only. */

const NAMES: Record<Query['kind'], string> = {
  github: 'GitHub',
  linear: 'Linear',
  jira: 'Jira',
  asana: 'Asana',
  notion: 'Notion',
};

function headers(query: Query, key: string): Record<string, string> {
  const base = { Accept: 'application/json', 'User-Agent': 'crewfloor' };
  // Linear personal keys go without `Bearer`; Jira's key is already a whole header value.
  if (query.kind === 'linear' || query.kind === 'jira') return { ...base, Authorization: key };
  const bearer = { ...base, Authorization: `Bearer ${key}` };
  return query.kind === 'notion' ? { ...bearer, 'Notion-Version': NOTION_VERSION } : bearer;
}

/** GET, or POST when there is a body. Redirects are not followed, so the key goes to one host. */
function reader(query: Query, key: string, request: typeof fetch): Get {
  const tracker = NAMES[query.kind];
  return async (url, schema, body) => {
    const response = await send(
      tracker,
      request,
      url,
      {
        method: body === undefined ? 'GET' : 'POST',
        redirect: 'manual',
        headers: {
          ...headers(query, key),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      query.what,
    );
    if (!response.ok)
      throw new Error(`${tracker} answered HTTP ${response.status} for ${query.what}`);
    return parseReply(tracker, schema, safeJson(await response.text()), query.what);
  };
}

/** The in-between issue statuses, or none when GitHub shows no status here (it is in preview). */
async function githubStates(query: Query, get: Get): Promise<Found> {
  const schema = z.array(z.object({ status: z.unknown() }).partial());
  const rows = await get(`${GITHUB}/repos/${query.parent}/issues?state=all&per_page=100`, schema);
  return { items: rows.some((x) => x.status) ? [item('In progress'), item('In review')] : [] };
}

async function github(query: Query, get: Get): Promise<Found> {
  const repo = /^[A-Za-z0-9-]+\/(?!\.{1,2}$)[A-Za-z0-9._-]+$/;
  if (query.what !== 'repos' && !repo.test(query.parent!))
    throw new Error('Use a repository such as octocat/hello');
  if (query.what === 'states') return githubStates(query, get);
  const schema = z.array(
    z.object({
      name: z.string().optional(),
      full_name: z.string().optional(),
      title: z.string().optional(),
      number: z.number().optional(),
    }),
  );
  const path = {
    repos: '/user/repos?sort=pushed&',
    labels: `/repos/${query.parent}/labels?`,
    milestones: `/repos/${query.parent}/milestones?`,
  }[query.what as 'repos'];
  const items: DiscoveredItem[] = [];
  for (let page = 1; page <= PAGES; page++) {
    const rows = await get(`${GITHUB}${path}per_page=100&page=${page}`, schema);
    for (const r of rows)
      if (query.what === 'milestones') items.push(item(String(r.number), r.title));
      else items.push(item(query.what === 'repos' ? r.full_name! : r.name!));
    if (rows.length < 100) return { items };
  }
  return { items, more: true };
}

const connection = <S extends z.ZodTypeAny>(node: S) =>
  z.object({ nodes: z.array(node), pageInfo: z.object({ hasNextPage: z.boolean() }).optional() });

/** One page of 100 each; more than that in one Linear team is reported as truncated. */
async function linear(query: Query, get: Get): Promise<Found> {
  const node = z.object({
    id: z.string(),
    name: z.string(),
    key: z.string().optional(),
    type: z.string().optional(),
  });
  const team = 'team: { key: { eq: $team } }';
  const selections = {
    teams: 'teams(first: 100) { nodes { id key name }',
    projects: `projects(first: 100, filter: { accessibleTeams: { some: { key: { eq: $team } } } }) { nodes { id name }`,
    states: `workflowStates(first: 100, filter: { ${team} }) { nodes { id name type }`,
    labels: `issueLabels(first: 100, filter: { or: [{ ${team} }, { team: { null: true } }] }) { nodes { id name }`,
  };
  const what = query.what as keyof typeof selections;
  const variables = what === 'teams' ? '' : '($team: String!)';
  const { data } = await get(LINEAR, z.object({ data: z.record(z.string(), connection(node)) }), {
    query: `query Discover${variables} { ${selections[what]} pageInfo { hasNextPage } } }`,
    variables: what === 'teams' ? {} : { team: query.parent },
  });
  const [found] = Object.values(data);
  const items = found.nodes.map((n) => {
    if (what === 'teams') return item(n.key!, n.name);
    if (what === 'projects') return item(n.id, n.name);
    return item(n.name, n.name, what === 'states' ? { type: n.type } : undefined);
  });
  return { items, more: found.pageInfo?.hasNextPage };
}

async function jira(query: Query, get: Get, base: string): Promise<Found> {
  const api = `${base}/rest/api/3`;
  if (query.what === 'statuses') {
    const status = named.extend({ statusCategory: z.object({ key: z.string() }) });
    const types = await get(
      `${api}/project/${encodeURIComponent(query.parent!)}/statuses`,
      z.array(z.object({ statuses: z.array(status) })),
    );
    // Listed once per issue type.
    const unique = new Map(types.flatMap((t) => t.statuses).map((x) => [x.name, x]));
    return {
      items: [...unique.values()].map((x) => item(x.name, x.name, { type: x.statusCategory.key })),
    };
  }
  const schema = z.object({
    values: z.array(named.extend({ key: z.string() })),
    isLast: z.boolean(),
  });
  const items: DiscoveredItem[] = [];
  for (let page = 0; page < PAGES; page++) {
    const reply = await get(`${api}/project/search?maxResults=100&startAt=${page * 100}`, schema);
    items.push(...reply.values.map((p) => item(p.key, p.name)));
    if (reply.isLast) return { items };
  }
  return { items, more: true };
}

const providers = { github, linear, asana, notion };

export async function discover(query: Query, key: string, request: typeof fetch) {
  let found: Found;
  if (query.kind === 'jira') {
    const { base, authorization } = await jiraAccess(query.jira!, key, request);
    found = await jira(query, reader(query, authorization, request), base);
  } else found = await providers[query.kind](query, reader(query, key, request));
  const { items, more } = found;
  return {
    items: items.filter((x) => x.id).slice(0, DISCOVER_LIMIT),
    truncated: !!more || items.length > DISCOVER_LIMIT,
  };
}
