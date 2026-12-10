import { z } from 'zod';
import type { DiscoveredItem } from '@crewfloor/shared';
import { BASE as ASANA } from './asana.js';
import { BASE as NOTION } from './notion.js';
import { item, named, PAGES, type Found, type Get, type Query } from './tracker-discover-base.js';

const gidList = z.object({
  data: z.array(named.extend({ gid: z.string() })),
  next_page: z.object({ offset: z.string() }).nullable().optional(),
});

async function asanaPages(get: Get, path: string) {
  const rows: z.infer<typeof gidList>['data'] = [];
  let offset = '';
  for (let page = 0; page < PAGES; page++) {
    const reply = await get(`${ASANA}${path}limit=100${offset}`, gidList);
    rows.push(...reply.data);
    if (!reply.next_page) return { rows, more: false };
    offset = `&offset=${encodeURIComponent(reply.next_page.offset)}`;
  }
  return { rows, more: true };
}

export async function asana(query: Query, get: Get): Promise<Found> {
  const parent = encodeURIComponent(query.parent ?? '');
  if (query.what === 'sections') {
    const { rows, more } = await asanaPages(get, `/projects/${parent}/sections?`);
    return { items: rows.map((x) => item(x.name)), more };
  }
  if (query.what === 'tags') {
    // Tags belong to the project's workspace, not to the project.
    const { data } = await get(
      `${ASANA}/projects/${parent}?opt_fields=workspace`,
      z.object({ data: z.object({ workspace: z.object({ gid: z.string() }) }) }),
    );
    const { rows, more } = await asanaPages(get, `/tags?workspace=${data.workspace.gid}&`);
    return { items: rows.map((x) => item(x.name)), more };
  }
  const workspaces = await asanaPages(get, '/workspaces?');
  const items: DiscoveredItem[] = [];
  let more = workspaces.more;
  for (const w of workspaces.rows) {
    const projects = await asanaPages(get, `/projects?workspace=${w.gid}&archived=false&`);
    more ||= projects.more;
    // The workspace tells same-named projects apart.
    const suffix = workspaces.rows.length > 1 ? ` (${w.name})` : '';
    items.push(...projects.rows.map((p) => item(p.gid, p.name + suffix)));
  }
  return { items, more };
}

export async function notion(query: Query, get: Get): Promise<Found> {
  const options = z.object({ options: z.array(named) }).optional();
  if (query.what === 'properties') {
    const property = z.object({
      type: z.string(),
      status: options,
      select: options,
      multi_select: options,
    });
    const { properties } = await get(
      `${NOTION}/databases/${encodeURIComponent(query.parent!)}`,
      z.object({ properties: z.record(z.string(), property) }),
    );
    const items = Object.entries(properties).flatMap(([name, p]) => {
      const choices = p.status ?? p.select ?? p.multi_select;
      if (!choices) return [];
      const names = choices.options.slice(0, 100).map((o) => o.name.slice(0, 100));
      return [item(name, name, { type: p.type, options: names })];
    });
    return { items };
  }
  const schema = z.object({
    results: z.array(
      z.object({ id: z.string(), title: z.array(z.object({ plain_text: z.string() })) }),
    ),
    has_more: z.boolean(),
    next_cursor: z.string().nullable().optional(),
  });
  const items: DiscoveredItem[] = [];
  let start: string | undefined;
  for (let page = 0; page < PAGES; page++) {
    const reply = await get(`${NOTION}/search`, schema, {
      filter: { property: 'object', value: 'database' },
      page_size: 100,
      start_cursor: start,
    });
    for (const d of reply.results)
      items.push(item(d.id, d.title.map((t) => t.plain_text).join('') || 'Untitled'));
    if (!reply.has_more || !reply.next_cursor) return { items };
    start = reply.next_cursor;
  }
  return { items, more: true };
}
