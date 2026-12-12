import { z } from 'zod';
import { and, asc, eq, gt, inArray, or, sql as dsql } from 'drizzle-orm';
import {
  externalContentSchema,
  type ExternalContentItem,
  type ExternalSessionEvent,
  type ExternalSessionUsage,
  type LocalProvider,
} from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';

/** Bodies above this per session are trimmed oldest first; the rows and their order stay. */
export const SESSION_CONTENT_CAP_BYTES = 20 * 1024 * 1024;
const t = s.externalSessionEvents;

/**
 * Moves `content` off a session event's data so it is stored only in `external_session_events`,
 * not in `events` or `sessions.data`. A malformed list throws: the ingest request fails with 400
 * and the runner moves the event to its rejected folder.
 */
export function takeSessionContent(data: Record<string, unknown>): ExternalContentItem[] {
  if (data.content === undefined) return [];
  const content = externalContentSchema.parse(data.content);
  delete data.content;
  return content;
}

/**
 * Items whose `key` the session already stored, or that repeat a key earlier in the batch, are
 * dropped: the hook and the transcript tail report the same tool call, and the tail re-sends lines
 * after a crash or a replaced transcript (#238).
 */
async function unseen(tx: Tx, sessionId: string, items: ExternalContentItem[]) {
  const keys = [...new Set(items.flatMap((item) => (item.key ? [item.key] : [])))];
  const key = dsql<string>`${t.data}->>'key'`;
  const stored = keys.length
    ? await tx
        .select({ key })
        .from(t)
        .where(and(eq(t.sessionId, sessionId), inArray(key, keys)))
    : [];
  const seen = new Set(stored.map((row) => row.key));
  return items.filter((item) => {
    if (!item.key) return true;
    if (seen.has(item.key)) return false;
    seen.add(item.key);
    return true;
  });
}

const carriedFields = {
  transcriptPath: z.string().max(4096),
  model: z.string().max(100),
  contextTokens: z.number().int().nonnegative(),
  /** The model's context window, which the Codex rollout reports (#239). */
  contextWindow: z.number().int().positive(),
};
/**
 * Session fields only some events name (#238): a valid value on this event wins, else the stored
 * one is kept; an invalid value is dropped. Sets them on `d` and returns them.
 */
export function carrySessionFields(d: Record<string, unknown>, previous?: Record<string, unknown>) {
  const carried: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(carriedFields)) {
    const value = [d[key], previous?.[key]].find((v) => schema.safeParse(v).success);
    delete d[key];
    if (value !== undefined) carried[key] = d[key] = value;
  }
  return carried;
}

/** Appends items after the session's last `seq`; the caller holds the session's advisory lock. */
export async function recordSessionContent(
  tx: Tx,
  sessionId: string,
  at: Date,
  received: ExternalContentItem[],
) {
  const items = await unseen(tx, sessionId, received);
  if (!items.length) return;
  const [{ last }] = await tx
    .select({ last: dsql<number>`coalesce(max(${t.seq}), 0)::int` })
    .from(t)
    .where(eq(t.sessionId, sessionId));
  await tx.insert(t).values(
    items.map((item, i) => ({
      sessionId,
      seq: last + i + 1,
      at: item.at ? new Date(item.at) : at,
      kind: item.kind,
      toolName: item.toolName ?? null,
      toolUseId: item.toolUseId ?? null,
      text: item.text ?? null,
      data: { ...item.data, ...(item.key ? { key: item.key } : {}) },
      inputTokens: item.inputTokens ?? null,
      outputTokens: item.outputTokens ?? null,
      bytes: Buffer.byteLength(item.text ?? ''),
    })),
  );
  await trimSessionContent(tx, sessionId);
}

/** Clears the oldest bodies until the newest ones fit in the cap. */
export async function trimSessionContent(
  tx: Pick<Tx, 'execute'>,
  sessionId: string,
  cap = SESSION_CONTENT_CAP_BYTES,
) {
  await tx.execute(dsql`
    UPDATE external_session_events e
    SET text = NULL, bytes = 0, data = e.data || '{"trimmed": true}'::jsonb
    FROM (
      SELECT id, sum(bytes) OVER (ORDER BY seq DESC) AS total
      FROM external_session_events WHERE session_id = ${sessionId}
    ) newest
    WHERE e.id = newest.id AND newest.total > ${cap} AND e.bytes > 0`);
}

/** One page of a session's content after `after`; `next` is the cursor for the following page. */
export async function listSessionEvents(sessionId: string, after: number, limit: number) {
  const [session] = await db
    .select({ id: s.sessions.id })
    .from(s.sessions)
    .where(eq(s.sessions.id, sessionId));
  if (!session) throw new NotFoundError('Session not found');
  const rows = await db
    .select({
      id: t.id,
      seq: t.seq,
      at: t.at,
      kind: t.kind,
      toolName: t.toolName,
      toolUseId: t.toolUseId,
      text: t.text,
      data: t.data,
      inputTokens: t.inputTokens,
      outputTokens: t.outputTokens,
    })
    .from(t)
    .where(and(eq(t.sessionId, sessionId), gt(t.seq, after)))
    .orderBy(asc(t.seq))
    .limit(limit);
  const events: ExternalSessionEvent[] = rows.map((row) => ({
    ...row,
    at: row.at.toISOString(),
  }));
  return {
    events,
    next: rows.length === limit ? rows[rows.length - 1].seq : null,
    usage: await sessionUsage(sessionId),
  };
}

/**
 * Token totals over every stored item, not only the page: one provider message counts once with
 * its largest report, since transcript lines of one message repeat its usage. Null when no item
 * reported tokens (hook-only capture). Items removed by retention no longer count.
 */
/** A stored token count, or NULL when an older row holds anything but digits (#48: no 22P02). */
const count = (key: string) =>
  dsql.raw(`CASE WHEN data->>'${key}' ~ '^[0-9]{1,18}$' THEN (data->>'${key}')::bigint END`);

export async function sessionUsage(sessionId: string): Promise<ExternalSessionUsage | null> {
  const [row] = await db.execute<{ messages: number } & ExternalSessionUsage>(dsql`
    SELECT count(*)::int AS messages,
      coalesce(sum(i), 0)::float8 AS input, coalesce(sum(o), 0)::float8 AS output,
      coalesce(sum(cr), 0)::float8 AS "cacheRead", coalesce(sum(cc), 0)::float8 AS "cacheCreation"
    FROM (
      SELECT max(input_tokens) AS i, max(output_tokens) AS o,
        max(${count('cacheReadTokens')}) AS cr,
        max(${count('cacheCreationTokens')}) AS cc
      FROM external_session_events
      WHERE session_id = ${sessionId} AND (input_tokens IS NOT NULL OR output_tokens IS NOT NULL)
      GROUP BY coalesce(data->>'messageId', id::text)
    ) per_message`);
  if (!row?.messages) return null;
  const { input, output, cacheRead, cacheCreation } = row;
  return { input, output, cacheRead, cacheCreation };
}

/** Deletes every stored body of one provider's sessions; the sessions themselves stay. */
export async function deleteCapturedContent(provider: LocalProvider) {
  const deleted = await db
    .delete(t)
    .where(dsql`${t.sessionId} IN (SELECT id FROM sessions WHERE provider = ${provider})`)
    .returning({ id: t.id });
  return deleted.length;
}

/**
 * Removes an external session from the lists (#284): hides it and its subagents and deletes their
 * captured content. Managed sessions belong to a run and are refused. A newer observation of the
 * session shows it again (see `ingest`).
 */
export async function removeSession(sessionId: string) {
  return db.transaction(async (tx) => {
    const [session] = await tx
      .select({ managed: s.sessions.managed })
      .from(s.sessions)
      .where(eq(s.sessions.id, sessionId))
      .for('update');
    if (!session) throw new NotFoundError('Session not found');
    if (session.managed)
      throw new ConflictError('A managed session belongs to its run; archive the run instead');
    const ids = (
      await tx
        .update(s.sessions)
        .set({ hiddenAt: new Date() })
        .where(
          and(
            eq(s.sessions.managed, false),
            or(eq(s.sessions.id, sessionId), eq(s.sessions.parentId, sessionId)),
          ),
        )
        .returning({ id: s.sessions.id })
    ).map((r) => r.id);
    if (ids.length) await tx.delete(t).where(inArray(t.sessionId, ids));
    return { removed: ids.length };
  });
}

/** Removes every external session not seen for `hours` (#284), like `removeSession` in bulk. */
export async function removeStaleSessions(hours: number) {
  return db.transaction(async (tx) => {
    const ids = (
      await tx
        .update(s.sessions)
        .set({ hiddenAt: new Date() })
        .where(
          dsql`${s.sessions.managed} = false AND ${s.sessions.hiddenAt} IS NULL
            AND ${s.sessions.lastSeen} < now() - make_interval(hours => ${hours})`,
        )
        .returning({ id: s.sessions.id })
    ).map((r) => r.id);
    if (ids.length) await tx.delete(t).where(inArray(t.sessionId, ids));
    return { removed: ids.length };
  });
}

/** Follows the event retention setting, like `events` (worker, hourly). */
export async function pruneSessionContent(days: number) {
  await db.delete(t).where(dsql`${t.at} < now() - make_interval(days => ${days})`);
}
