import {
  PREVIEW_LIMIT,
  redact,
  trackerQueryCommandSchema,
  type ExternalTask,
  type TrackerQuery,
  type TrackerQueryResult,
} from '@crewfloor/shared';
import { resolveSecret } from './config.js';
import { notionTaskSource } from './notion.js';
import { taskSourceFactories } from './task-sources.js';
import { discover } from './tracker-discover.js';

const PREVIEW_PAGES = 5;

// Lists and searches read no Notion page bodies: one request per page is too slow to wait for.
const lightSource = (kind: string, config: unknown, secret: string, request: typeof fetch) =>
  kind === 'notion'
    ? notionTaskSource(config, secret, request, undefined, { bodies: false })
    : taskSourceFactories[kind](config, secret, request);

const summary = ({ externalId, url, title, status }: ExternalTask) => ({
  externalId,
  url,
  title,
  status,
});

async function search(
  query: Extract<TrackerQuery, { op: 'search' }>,
  secret: string,
  request: typeof fetch,
): Promise<TrackerQueryResult> {
  const source = lightSource(query.kind, query.config, secret, request);
  const page = await source.search(query.query, query.cursor);
  return {
    tasks: page.tasks.map(summary),
    cursor: page.done ? null : page.cursor,
    truncated: !page.done,
  };
}

/** The one item a pasted link names, if it is in the source. */
async function lookup(
  query: Extract<TrackerQuery, { op: 'lookup' }>,
  secret: string,
  request: typeof fetch,
): Promise<TrackerQueryResult> {
  const source = lightSource(query.kind, query.config, secret, request);
  // Linear ids are UUIDs, so a key is searched for and matched by the issue's URL.
  if (query.kind === 'linear') {
    const url = new RegExp(`/issue/${query.ref}(/|$)`, 'i');
    const { tasks } = await source.search(query.ref, null);
    return { tasks: tasks.filter((t) => url.test(t.url)).map(summary) };
  }
  return { tasks: (await source.getMany([query.ref])).map((x) => summary(x.task)) };
}

/** The first matching tasks, read with the same `list` the first sync runs. */
async function preview(
  kind: string,
  config: unknown,
  secret: string,
  request: typeof fetch,
): Promise<TrackerQueryResult> {
  const source = lightSource(kind, config, secret, request);
  const tasks: NonNullable<TrackerQueryResult['tasks']> = [];
  let cursor: string | null = null;
  let done = false;
  // Asana and Notion filter after reading, so a page can hold no match.
  for (let page = 0; page < PREVIEW_PAGES && !done && tasks.length < PREVIEW_LIMIT; page++) {
    const result = await source.list(cursor);
    tasks.push(...result.tasks.map(summary));
    ({ cursor, done } = result);
  }
  return { tasks: tasks.slice(0, PREVIEW_LIMIT), truncated: !done || tasks.length > PREVIEW_LIMIT };
}

function answer(query: TrackerQuery, secret: string, request: typeof fetch) {
  if (query.op === 'preview') return preview(query.kind, query.config, secret, request);
  if (query.op === 'search') return search(query, secret, request);
  if (query.op === 'lookup') return lookup(query, secret, request);
  return discover(query, secret, request);
}

/** Always resolves: a failure is one line without the key. */
export async function runTrackerQuery(
  raw: unknown,
  request: typeof fetch = fetch,
): Promise<TrackerQueryResult> {
  let secret: string | undefined;
  try {
    const { connection, query } = trackerQueryCommandSchema.parse(raw);
    secret = resolveSecret(connection);
    return await answer(query, secret, request);
  } catch (e) {
    let message = e instanceof Error ? e.message : String(e);
    if (secret) message = message.split(secret).join('[REDACTED]');
    return { error: redact(message).split('\n')[0].slice(0, 500) };
  }
}
