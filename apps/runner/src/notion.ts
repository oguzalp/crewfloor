import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import {
  notionSourceConfigSchema,
  type ExternalTask,
  type FetchedTask,
  type TaskSource,
  type TrackerComment,
  type TaskStatus,
} from '@crewfloor/shared';
import { markdownToPlain, OWN_REF } from './asana.js';
import { newestComments, parseReply, safeJson, send, trackerComment } from './tracker-http.js';

export const BASE = 'https://api.notion.com/v1';
// Pinned: the next versions move queries to data sources.
export const VERSION = '2022-06-28';
const PAGE = 100;
const SEARCH_PAGE = 50;
const COMMENT_SCAN_PAGES = 10;
const SINCE_OVERLAP_MS = 60_000;
const MAX_ATTEMPTS = 3;
// A longer Retry-After fails the sync with the time to retry instead of blocking the runner.
const MAX_RETRY_WAIT_S = 30;
// Notion's limit for one rich text object.
const TEXT_LIMIT = 2000;
const BODY_LIMIT = 30000;

const richText = z.array(
  z.object({ plain_text: z.string(), href: z.string().nullable().optional() }).passthrough(),
);
const option = z.object({ name: z.string() }).passthrough().nullable();
// Notion's wire format, only the fields read here; unknown keys pass.
const pageSchema = z
  .object({
    id: z.string(),
    url: z.string().url(),
    archived: z.boolean().optional(),
    last_edited_time: z.string().optional(),
    parent: z.object({ database_id: z.string().optional() }).passthrough().optional(),
    properties: z.record(
      z.string(),
      z
        .object({
          type: z.string(),
          title: richText.optional(),
          status: option.optional(),
          select: option.optional(),
          multi_select: z.array(z.object({ name: z.string() }).passthrough()).optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();
type Page = z.infer<typeof pageSchema>;
const querySchema = z
  .object({
    results: z.array(pageSchema),
    has_more: z.boolean(),
    next_cursor: z.string().nullable().optional(),
  })
  .passthrough();
const block = z.object({ type: z.string(), has_children: z.boolean().optional() }).passthrough();
type Block = z.infer<typeof block>;
const blocksSchema = z.object({ results: z.array(block) }).passthrough();
const commentsSchema = z
  .object({
    results: z.array(z.object({ rich_text: richText }).passthrough()),
    has_more: z.boolean(),
    next_cursor: z.string().nullable().optional(),
  })
  .passthrough();
const threadSchema = z
  .object({
    results: z.array(
      z
        .object({
          id: z.string(),
          rich_text: richText,
          created_time: z.string(),
          last_edited_time: z.string(),
          // Newer API versions name the author; 2022-06-28 may send only `created_by.id`.
          display_name: z.object({ resolved_name: z.string() }).passthrough().optional(),
        })
        .passthrough(),
    ),
    has_more: z.boolean(),
    next_cursor: z.string().nullable().optional(),
  })
  .passthrough();
const errorSchema = z.object({ message: z.string() }).passthrough();

const cursorSchema = z.object({
  since: z.string().datetime().nullable(),
  start: z.string().nullable(),
  passStart: z.string().datetime().nullable(),
});
type Cursor = z.infer<typeof cursorSchema>;
const firstPass: Cursor = { since: null, start: null, passStart: null };

/** A missing or unreadable cursor starts a new pass; the upsert makes re-reads harmless. */
function parseCursor(raw: string | null): Cursor {
  try {
    return raw ? cursorSchema.parse(JSON.parse(raw)) : firstPass;
  } catch {
    return firstPass;
  }
}

const inline = (text: z.infer<typeof richText> | undefined) =>
  (text ?? []).map((t) => (t.href ? `[${t.plain_text}](${t.href})` : t.plain_text)).join('');

/** One block as a Markdown line; types without text (images, embeds, …) are left out. */
export function blockToMarkdown(b: Block, number: number): string | null {
  const data = (b as Record<string, any>)[b.type] ?? {};
  const text = inline(data.rich_text);
  switch (b.type) {
    case 'paragraph':
      return text;
    case 'heading_1':
      return `# ${text}`;
    case 'heading_2':
      return `## ${text}`;
    case 'heading_3':
      return `### ${text}`;
    case 'bulleted_list_item':
      return `- ${text}`;
    case 'numbered_list_item':
      return `${number}. ${text}`;
    case 'to_do':
      return `- [${data.checked ? 'x' : ' '}] ${text}`;
    case 'quote':
    case 'callout':
      return `> ${text}`;
    case 'toggle':
      return text;
    case 'code':
      return `\`\`\`${data.language === 'plain text' ? '' : (data.language ?? '')}\n${text}\n\`\`\``;
    case 'divider':
      return '---';
    default:
      return null;
  }
}

/** The page body: top-level blocks, one blank line between them, list items kept together. */
export function blocksToMarkdown(blocks: Block[]) {
  let number = 0;
  let previous = '';
  const out: string[] = [];
  for (const b of blocks) {
    number = b.type === 'numbered_list_item' ? number + 1 : 0;
    const line = blockToMarkdown(b, number);
    if (line === null) continue;
    const list = /_list_item$|^to_do$/.test(b.type);
    out.push(out.length && !(list && previous === b.type) ? `\n${line}` : line);
    previous = b.type;
  }
  return out.join('\n').trim();
}

// Comments carry no hidden metadata, so the key travels as a short visible line.
const marker = (key: string) =>
  `Crewfloor ref ${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;

/** Splits text into rich text objects within Notion's 2000-character limit. */
const chunks = (text: string) =>
  Array.from({ length: Math.ceil(text.length / TEXT_LIMIT) }, (_, i) => ({
    type: 'text',
    text: { content: text.slice(i * TEXT_LIMIT, (i + 1) * TEXT_LIMIT) },
  }));

/** Pages of one Notion database as a task source; `request` and `wait` are seams for tests. */
export function notionTaskSource(
  rawConfig: unknown,
  token: string | undefined,
  request: typeof fetch = fetch,
  wait: (ms: number) => Promise<unknown> = sleep,
  // The wizard's preview reads no page bodies: one request per page is too slow to wait for.
  { bodies = true } = {},
): TaskSource {
  const config = notionSourceConfigSchema.parse(rawConfig);
  if (!token) throw new Error('Notion integration token is missing on this host');
  const map: Record<string, TaskStatus> = config.statusMap;

  /** One line naming the cause; never headers or the token. */
  async function httpError(response: Response, label: string) {
    const { status } = response;
    if (status === 401) return new Error('Notion rejected the integration token');
    if (status === 403)
      return new Error(
        `Notion refused ${label}: the integration needs read, update and comment capabilities`,
      );
    if (status === 404)
      return new Error(
        `Notion returned 404 for ${label}: share the database with the integration (••• → Connections)`,
      );
    const text = await response.text().catch(() => '');
    const message = errorSchema.safeParse(safeJson(text)).data?.message ?? text;
    return new Error(
      `Notion ${status} for ${label}: ${message.replace(/\s+/g, ' ').slice(0, 200)}`,
    );
  }

  /** One REST call; a short 429 or 529 waits `Retry-After` and retries, up to three attempts. */
  async function call(label: string, method: string, path: string, body?: unknown, ok404 = false) {
    for (let attempt = 1; ; attempt++) {
      const response = await send(
        'Notion',
        request,
        `${BASE}${path}`,
        {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            'Notion-Version': VERSION,
            Accept: 'application/json',
            'User-Agent': 'crewfloor',
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        },
        label,
      );
      if (response.status === 429 || response.status === 529) {
        const retryAfter = Number(response.headers.get('retry-after'));
        if (retryAfter > 0 && retryAfter <= MAX_RETRY_WAIT_S && attempt < MAX_ATTEMPTS) {
          await wait(retryAfter * 1000);
          continue;
        }
        const reset = new Date(Date.now() + (retryAfter > 0 ? retryAfter : 60) * 1000);
        throw new Error(`Notion rate limit reached; retry after ${reset.toISOString()}`);
      }
      if (response.ok || (ok404 && response.status === 404)) return response;
      throw await httpError(response, label);
    }
  }

  async function read<S extends z.ZodTypeAny>(response: Response, schema: S, label: string) {
    const json = safeJson(await response.text());
    if (json === undefined) throw new Error(`Notion sent invalid JSON for ${label}`);
    return parseReply('Notion', schema, json, `${label} reply`);
  }

  const status = (page: Page) => page.properties[config.statusProperty];
  const statusName = (page: Page) => {
    const p = status(page);
    return (p?.type === 'status' ? p.status : p?.type === 'select' ? p.select : null)?.name;
  };
  const statusOf = (page: Page): TaskStatus => map[statusName(page) ?? ''] ?? 'new';
  const matches = (page: Page) => {
    if (config.filterProperty === null) return true;
    const p = page.properties[config.filterProperty];
    if (!p) return false;
    const names =
      p.type === 'multi_select'
        ? (p.multi_select ?? []).map((o) => o.name)
        : [(p.type === 'status' ? p.status : p.type === 'select' ? p.select : null)?.name];
    return names.includes(config.filterValue ?? '');
  };

  /** The page body as Markdown: the first 100 top-level blocks. */
  async function brief(pageId: string) {
    const label = 'page content';
    const { results } = await read(
      await call(label, 'GET', `/blocks/${pageId}/children?page_size=${PAGE}`),
      blocksSchema,
      label,
    );
    return blocksToMarkdown(results).slice(0, BODY_LIMIT);
  }

  async function toTask(page: Page): Promise<ExternalTask> {
    const title = inline(Object.values(page.properties).find((p) => p.type === 'title')?.title);
    return {
      externalId: page.id,
      url: page.url,
      title: title.trim().slice(0, 200) || `Notion page ${page.id}`,
      description: bodies ? await brief(page.id) : '',
      status: statusOf(page),
    };
  }

  async function getPage(id: string) {
    const response = await call(
      'get page',
      'GET',
      `/pages/${encodeURIComponent(id)}`,
      undefined,
      true,
    );
    if (response.status === 404) return null;
    const page = await read(response, pageSchema, 'get page');
    return page.archived ? null : page;
  }

  const inDatabase = (page: Page) =>
    page.parent?.database_id?.replace(/-/g, '').toLowerCase() === config.databaseId;

  async function getMany(externalIds: string[]) {
    const found: FetchedTask[] = [];
    for (const id of externalIds.filter((x) => /^[0-9a-f-]{32,36}$/i.test(x))) {
      const page = await getPage(id);
      if (page && inDatabase(page))
        found.push({
          task: await toTask(page),
          updatedAt: page.last_edited_time ?? new Date().toISOString(),
        });
    }
    return found;
  }

  async function search(query: string, cursor: string | null) {
    const text = query.trim();
    const body = {
      page_size: SEARCH_PAGE,
      sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }],
      // `title` is the id of the title property, whatever the database calls it.
      ...(text ? { filter: { property: 'title', title: { contains: text } } } : {}),
      ...(cursor ? { start_cursor: cursor } : {}),
    };
    const response = await call('search', 'POST', `/databases/${config.databaseId}/query`, body);
    const data = await read(response, querySchema, 'search');
    const tasks: ExternalTask[] = [];
    for (const page of data.results) tasks.push(await toTask(page));
    const next = data.has_more ? (data.next_cursor ?? null) : null;
    return { tasks, cursor: next, done: !next };
  }

  /** Whether a comment on the page carries this key's marker (first 1000 comments). */
  async function hasComment(pageId: string, line: string) {
    let start: string | undefined;
    for (let i = 0; i < COMMENT_SCAN_PAGES; i++) {
      const params = new URLSearchParams({ block_id: pageId, page_size: String(PAGE) });
      if (start) params.set('start_cursor', start);
      const label = 'comments';
      const listed = await read(
        await call(label, 'GET', `/comments?${params}`),
        commentsSchema,
        label,
      );
      if (listed.results.some((c) => inline(c.rich_text).includes(line))) return true;
      if (!listed.has_more || !listed.next_cursor) return false;
      start = listed.next_cursor;
    }
    return false;
  }

  /** Page-level comments, oldest first, as Markdown. */
  async function listComments(externalId: string) {
    const found: TrackerComment[] = [];
    let start: string | undefined;
    for (let i = 0; i < COMMENT_SCAN_PAGES; i++) {
      const params = new URLSearchParams({ block_id: externalId, page_size: String(PAGE) });
      if (start) params.set('start_cursor', start);
      const label = 'comments';
      const listed = await read(
        await call(label, 'GET', `/comments?${params}`),
        threadSchema,
        label,
      );
      for (const c of listed.results) {
        const text = inline(c.rich_text);
        found.push(
          trackerComment({
            id: c.id,
            author: c.display_name?.resolved_name ?? 'Notion user',
            body: text.replace(OWN_REF, ''),
            createdAt: c.created_time,
            updatedAt: c.last_edited_time,
            origin: OWN_REF.test(text) ? 'crewfloor' : 'tracker',
          }),
        );
      }
      if (!listed.has_more || !listed.next_cursor) return newestComments(found, false);
      start = listed.next_cursor;
    }
    // shortcut: past 1000 comments the newest go unread; Notion has no newest-first order.
    return newestComments(found, true);
  }

  async function comment(externalId: string, body: string, key: string) {
    const line = marker(key);
    if (await hasComment(externalId, line)) return;
    await call('add comment', 'POST', '/comments', {
      parent: { page_id: externalId },
      rich_text: chunks(`${markdownToPlain(body)}\n\n${line}`).slice(0, PAGE),
    });
  }

  return {
    getMany,
    search,
    async list(rawCursor) {
      const cursor = parseCursor(rawCursor);
      const query: Record<string, unknown> = { page_size: PAGE };
      // The first pass imports every page; later passes re-read the pages edited since.
      if (cursor.since)
        query.filter = {
          timestamp: 'last_edited_time',
          last_edited_time: { on_or_after: cursor.since },
        };
      if (cursor.start) query.start_cursor = cursor.start;
      const response = await call(
        'list pages',
        'POST',
        `/databases/${config.databaseId}/query`,
        query,
      );
      const data = await read(response, querySchema, 'list pages');
      const date = new Date(response.headers.get('date') ?? Date.now());
      const passStart =
        cursor.start === null
          ? (Number.isNaN(date.getTime()) ? new Date() : date).toISOString()
          : cursor.passStart;
      const tasks: ExternalTask[] = [];
      for (const page of data.results.filter(matches)) tasks.push(await toTask(page));
      if (data.has_more && data.next_cursor)
        return {
          tasks,
          cursor: JSON.stringify({ ...cursor, start: data.next_cursor, passStart }),
          done: false,
        };
      const since = new Date(Date.parse(passStart ?? new Date().toISOString()) - SINCE_OVERLAP_MS);
      const next: Cursor = { since: since.toISOString(), start: null, passStart: null };
      return { tasks, cursor: JSON.stringify(next), done: true };
    },
    async get(externalId) {
      const page = await getPage(externalId);
      return page && toTask(page);
    },
    async updateStatus(externalId, target) {
      const page = await getPage(externalId);
      if (!page) throw new Error(`Notion page ${externalId} was not found`);
      if (statusOf(page) === target) return;
      const property = status(page);
      if (property?.type !== 'status' && property?.type !== 'select')
        throw new Error(`Notion property "${config.statusProperty}" is not a Status or Select`);
      // An unmapped target cannot be named in Notion, so it stays as it is.
      const name = Object.keys(map).find((n) => map[n] === target);
      if (name === undefined) return;
      await call('update page', 'PATCH', `/pages/${encodeURIComponent(page.id)}`, {
        properties: { [config.statusProperty]: { [property.type]: { name } } },
      });
    },
    // #94: only the title goes back. The description is the page body, not a property, and a
    // Notion source has no label property; those edits stay on the board and are reported.
    async updateFields(externalId, fields) {
      if (fields.title !== undefined) {
        const page = await getPage(externalId);
        if (!page) throw new Error(`Notion page ${externalId} was not found`);
        const name = Object.keys(page.properties).find((k) => page.properties[k].type === 'title');
        if (!name) throw new Error(`Notion page ${externalId} has no title property`);
        await call('update page', 'PATCH', `/pages/${encodeURIComponent(page.id)}`, {
          properties: { [name]: { title: [{ type: 'text', text: { content: fields.title } }] } },
        });
      }
      const kept = [
        fields.description !== undefined && 'description',
        (fields.addLabels.length || fields.removeLabels.length) && 'labels',
      ].filter(Boolean);
      if (kept.length)
        throw new Error(`Notion takes only the title; the ${kept.join(' and ')} stay on the board`);
    },
    comment,
    link: (externalId, url, title, key) => comment(externalId, `[${title}](${url})`, key),
    listComments,
  };
}
