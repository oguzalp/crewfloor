import {
  outboxPayloadSchemas,
  PICK_BATCH,
  redact,
  taskSourceSyncCommandSchema,
  githubSourceConfigSchema,
  type CredentialCarrier,
  type ExternalTask,
  type TaskCommentsSync,
  type OutboxItem,
  type TaskSource,
  type TaskSourceSyncCommand,
  type TaskSourceSyncResult,
} from '@crewfloor/shared';
import { asanaTaskSource } from './asana.js';
import { connectionSecret } from './oauth.js';
import { githubToken, ISSUES_PERMISSIONS } from './github-app.js';
import { githubTaskSource } from './github.js';
import { jiraTaskSource } from './jira.js';
import { notionTaskSource } from './notion.js';
import { linearTaskSource } from './linear.js';

/** Builds the adapter for a source kind; each factory validates its own `config`. */
export type TaskSourceFactory = (
  config: unknown,
  secret: string | undefined,
  request?: typeof fetch,
) => TaskSource;
export const taskSourceFactories: Record<string, TaskSourceFactory> = {
  github: (config, secret, request) => githubTaskSource(config, secret, request),
  linear: (config, secret, request) => linearTaskSource(config, secret, request),
  jira: (config, secret, request) => jiraTaskSource(config, secret, request),
  asana: (config, secret, request) => asanaTaskSource(config, secret, request),
  notion: (config, secret, request) => notionTaskSource(config, secret, request),
};

const MAX_PAGES = 20;
// Covers clock skew and Notion's edit times, which are rounded down to the minute.
const PICK_OVERLAP_MS = 120_000;
type Post = (sourceId: string, body: TaskSourceSyncResult) => Promise<unknown>;
type Fail = (sourceId: string, error: string, leaseId?: string) => Promise<unknown>;
type PostComments = (sourceId: string, body: TaskCommentsSync) => Promise<unknown>;

/**
 * Sends one outbound change. A status that would reopen an item closed in the tracker is dropped
 * unless a person asked for it (#218); the closed item is returned, so its task follows the tracker.
 */
async function push(source: TaskSource, item: OutboxItem): Promise<ExternalTask | void> {
  if (item.op === 'status') {
    const { status, reopen } = outboxPayloadSchemas.status.parse(item.payload);
    if (status !== 'done' && !reopen) {
      const current = await source.get(item.externalId);
      if (current?.status === 'done') return current;
    }
    return source.updateStatus(item.externalId, status);
  }
  if (item.op === 'fields')
    return source.updateFields(item.externalId, outboxPayloadSchemas.fields.parse(item.payload));
  if (!item.key) throw new Error(`An outbound ${item.op} needs an idempotency key`);
  if (item.op === 'comment') {
    const { body } = outboxPayloadSchemas.comment.parse(item.payload);
    return source.comment(item.externalId, body, item.key);
  }
  const { url, title } = outboxPayloadSchemas.link.parse(item.payload);
  return source.link(item.externalId, url, title ?? url, item.key);
}
const message = (e: unknown) => redact(e instanceof Error ? e.message : String(e)).slice(0, 1000);

/**
 * Reads each task's thread and posts it on its own, so one failure neither loses the pages already
 * posted nor marks anything deleted; failures are summed up in one error for the caller.
 */
async function syncComments(
  source: TaskSource,
  sourceId: string,
  externalIds: Iterable<string>,
  postComments: PostComments,
) {
  const failed: string[] = [];
  for (const externalId of externalIds) {
    try {
      await postComments(sourceId, { externalId, ...(await source.listComments(externalId)) });
    } catch (e) {
      failed.push(`${externalId}: ${message(e)}`);
    }
  }
  if (failed.length)
    throw new Error(`Could not read comments of ${failed.length} task(s); ${failed[0]}`);
}

/**
 * Reads the picked items. With `pickOnly` that is the whole pass; otherwise the filter pass follows
 * and ends it, so these pages keep the cursor and never say done.
 */
async function pullPicked(
  source: TaskSource,
  command: TaskSourceSyncCommand,
  post: Post,
  threads: Set<string>,
) {
  const { picked, pickOnly } = command;
  const fresh = new Set(command.fresh);
  const since = Date.parse(command.pickedSince ?? '') - PICK_OVERLAP_MS;
  let from = 0;
  do {
    const batch = picked.slice(from, from + PICK_BATCH);
    const found = batch.length ? await source.getMany(batch) : [];
    from += PICK_BATCH;
    await post(command.sourceId, {
      tasks: found.map((x) => x.task),
      cursor: command.cursor,
      done: pickOnly && from >= picked.length,
    });
    // No `pickedSince` gives NaN, and nothing is older than NaN.
    for (const { task, updatedAt } of found)
      if (fresh.has(task.externalId) || !(Date.parse(updatedAt) < since))
        threads.add(task.externalId);
  } while (from < picked.length);
}

/** Re-reads the known tasks a webhook named, and their comments; the cursor stays where it is (#68). */
async function pullHinted(
  source: TaskSource,
  command: TaskSourceSyncCommand,
  post: Post,
  threads: Set<string>,
) {
  if (!command.hinted.length) return;
  const found = await source.getMany(command.hinted);
  await post(command.sourceId, {
    tasks: found.map((x) => x.task),
    cursor: command.cursor,
    done: false,
  });
  // Only those still there: an id gone from the tracker would fail its comment read.
  for (const { task } of found) threads.add(task.externalId);
}

/** Up to 20 pages of what matches the source's filter. */
async function pullMatching(
  source: TaskSource,
  command: TaskSourceSyncCommand,
  post: Post,
  threads: Set<string>,
) {
  let cursor = command.cursor;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await source.list(cursor);
    await post(command.sourceId, result);
    // An item outside the filter only updates a task; active ones have their comments read anyway.
    for (const task of result.tasks) if (!task.updateOnly) threads.add(task.externalId);
    cursor = result.cursor;
    if (result.done) break;
  }
}

/** #8: a GitHub source with a GitHub App connection syncs with an installation token for its repository. */
async function sourceSecret(
  kind: string,
  config: unknown,
  connection: CredentialCarrier | null | undefined,
) {
  if (!connection) return undefined;
  if (kind !== 'github' || connection.kind !== 'github_app') return connectionSecret(connection);
  const { owner, repo } = githubSourceConfigSchema.parse(config);
  return githubToken(connection, `${owner}/${repo}`, ISSUES_PERMISSIONS);
}

/**
 * Pushes pending outbound changes, re-reads the tasks a webhook named, pulls up to 20 pages and posts each one back, then reads the
 * comments of every pulled task and every active one. The secret is read here, on the host, and
 * never leaves it. A failed attempt is reported with `fail` and retried by the next lease; the
 * outbox report is posted first so a failed pull cannot lose it.
 */
export async function syncTaskSource(
  raw: unknown,
  postPage: Post,
  fail: Fail,
  postComments: PostComments,
  factories: Record<string, TaskSourceFactory> = taskSourceFactories,
) {
  const command = taskSourceSyncCommandSchema.parse(raw);
  // Every page names the lease, so the API can tell an expired sync's late pages apart (#53).
  const post: Post = (id, body) => postPage(id, { ...body, leaseId: command.leaseId });
  try {
    const factory = factories[command.kind];
    if (!factory) throw new Error(`Unknown task source kind "${command.kind}"`);
    const secret = await sourceSecret(command.kind, command.config, command.connection);
    const source = factory(command.config, secret);
    const delivered: string[] = [];
    const failed: { id: string; error: string }[] = [];
    const closed: ExternalTask[] = [];
    for (const item of command.outbox) {
      try {
        const task = await push(source, item);
        if (task) closed.push({ ...task, updateOnly: true });
        delivered.push(item.id);
      } catch (e) {
        failed.push({ id: item.id, error: message(e) });
      }
    }
    // A page that keeps the cursor: it settles the outbox and closes the tasks found closed.
    if (command.outbox.length)
      await post(command.sourceId, {
        tasks: closed,
        cursor: command.cursor,
        done: false,
        delivered,
        failed,
      });
    // Notion does not bump a page's edit time on a new comment, so active tasks are always read.
    const threads = new Set(command.active);
    // A thread just posted to is read back, whatever the task's status.
    for (const item of command.outbox)
      if (item.op !== 'status' && delivered.includes(item.id)) threads.add(item.externalId);
    await pullHinted(source, command, post, threads);
    if (command.pickOnly || command.picked.length) await pullPicked(source, command, post, threads);
    if (!command.pickOnly) await pullMatching(source, command, post, threads);
    await syncComments(source, command.sourceId, threads, postComments);
  } catch (e) {
    await fail(command.sourceId, message(e), command.leaseId);
  }
}
