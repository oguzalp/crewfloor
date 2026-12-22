import { and, eq, isNull, ne, sql as dsql } from 'drizzle-orm';
import {
  PICK_LIMIT,
  taskSourceImportSchema,
  taskSourceInputSchema,
  taskSourcePatchSchema,
} from '@crewfloor/shared';
import { config } from './config.js';
import { db, type Tx } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';
import { MAX_ATTEMPTS } from './task-comments.js';
import { seal, tryOpen } from './secret-box.js';

// Everything but the cursor, which only the adapter reads, and the webhook secret (#68).
const publicColumns = {
  id: s.taskSources.id,
  name: s.taskSources.name,
  kind: s.taskSources.kind,
  config: s.taskSources.config,
  connectionId: s.taskSources.connectionId,
  syncedAt: s.taskSources.syncedAt,
  nextSyncAt: s.taskSources.nextSyncAt,
  syncIntervalMinutes: s.taskSources.syncIntervalMinutes,
  importMode: s.taskSources.importMode,
  // Due or leased to the runner; the screens poll while this is true.
  syncing: dsql<boolean>`(${s.taskSources.nextSyncAt} <= now()
    OR coalesce(${s.taskSources.syncStartedAt} > now() - interval '10 minutes', false))`,
  lastError: s.taskSources.lastError,
  lastErrorAt: s.taskSources.lastErrorAt,
  // Outbound changes given up on. The table name is spelled out: Drizzle would render a bare "id".
  failedPushes: dsql<number>`(SELECT count(*)::int FROM task_outbox o JOIN tasks t ON t.id = o.task_id
    WHERE t.source_id = task_sources.id AND o.done_at IS NULL AND o.attempts >= ${MAX_ATTEMPTS})`,
  failedPushError: dsql<string | null>`(SELECT o.last_error FROM task_outbox o
    JOIN tasks t ON t.id = o.task_id WHERE t.source_id = task_sources.id AND o.done_at IS NULL
    AND o.attempts >= ${MAX_ATTEMPTS} ORDER BY o.created_at DESC LIMIT 1)`,
  webhookSecretSetAt: s.taskSources.webhookSecretSetAt,
  webhookLastAt: s.taskSources.webhookLastAt,
  webhookStatus: s.taskSources.webhookStatus,
  webhookPendingToken: s.taskSources.webhookPendingToken,
  archivedAt: s.taskSources.archivedAt,
};

/** Adds the hook URL (hosted only: a local URL is unreachable for a tracker) and opens Notion's pending token. */
const present = <Row extends { id: string; kind: string; webhookPendingToken: Buffer | null }>({
  webhookPendingToken,
  ...row
}: Row) => ({
  ...row,
  webhookUrl:
    config.hosted && row.kind !== 'local' ? `${config.origin}/api/v1/hooks/${row.id}` : null,
  webhookPendingToken: tryOpen(webhookPendingToken, row.id),
});

// Which connection kind each tracker needs; F4 trackers add one entry.
const connectionFor = {
  github: [['github_token', 'github_app'], 'a GitHub token or GitHub App'],
  linear: [['linear_key'], 'a Linear API key'],
  jira: [['jira_token'], 'a Jira API token'],
  asana: [['asana_token'], 'an Asana access token'],
  notion: [['notion_token'], 'a Notion integration token'],
} as const;

export async function requireConnection(
  tx: Tx,
  sourceKind: keyof typeof connectionFor,
  connectionId: string,
  sourceConfig?: object,
) {
  const [kinds, label] = connectionFor[sourceKind];
  const [connection] = await tx
    .select({
      name: s.connections.name,
      kind: s.connections.kind,
      credentialSource: s.connections.credentialSource,
    })
    .from(s.connections)
    .where(eq(s.connections.id, connectionId));
  if (!connection) throw new Error('Connection not found');
  if (!(kinds as readonly string[]).includes(connection.kind))
    throw new Error(`Connection "${connection.name}" is not ${label}`);
  // #9: only an OAuth sign-in works without the account's email.
  if (sourceKind === 'jira' && sourceConfig && connection.credentialSource !== 'oauth')
    if (!('email' in sourceConfig && sourceConfig.email))
      throw new Error('A Jira API token needs the account email');
}

export async function listTaskSources() {
  const rows = await db.select(publicColumns).from(s.taskSources).orderBy(s.taskSources.createdAt);
  return rows.map(present);
}

/** A new source is due at once (`next_sync_at` defaults to now), so the next tick imports it. */
export async function createTaskSource(raw: unknown) {
  const input = taskSourceInputSchema.parse(raw);
  return db.transaction(async (tx) => {
    await requireConnection(tx, input.kind, input.connectionId, input.config);
    const [row] = await tx.insert(s.taskSources).values(input).returning(publicColumns);
    return present(row);
  });
}

/**
 * Edits name, connection, filter, import mode or webhook secret. A new filter or mode starts a fresh import (cursor
 * reset, due now); tasks already imported stay.
 */
export async function updateTaskSource(id: string, raw: unknown) {
  const patch = taskSourcePatchSchema.parse(raw);
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(s.taskSources)
      .where(eq(s.taskSources.id, id))
      .for('update');
    if (!current) throw new NotFoundError('Task source not found');
    if (current.kind === 'local') throw new Error('The local task source cannot be edited');
    const next = taskSourceInputSchema.parse({
      kind: current.kind,
      name: patch.name ?? current.name,
      connectionId: patch.connectionId ?? current.connectionId,
      config: patch.config ?? current.config,
      syncIntervalMinutes: patch.syncIntervalMinutes ?? current.syncIntervalMinutes,
      importMode: patch.importMode ?? current.importMode,
    });
    await requireConnection(tx, next.kind, next.connectionId, next.config);
    const [row] = await tx
      .update(s.taskSources)
      .set({
        ...next,
        // A shorter interval applies now, not after the old one has run out. A running sync
        // keeps its lease and picks the new interval up when it finishes.
        ...(patch.syncIntervalMinutes
          ? {
              nextSyncAt: dsql`CASE WHEN sync_started_at IS NULL
                THEN least(next_sync_at, now() + make_interval(mins => ${patch.syncIntervalMinutes}))
                ELSE next_sync_at END`,
            }
          : {}),
        ...(patch.config || next.importMode !== current.importMode
          ? { cursor: null, nextSyncAt: dsql`now()`, lastError: null, lastErrorAt: null }
          : {}),
        // Sealing without CREWFLOOR_SECRET_KEY throws a 409 and rolls the whole edit back.
        ...(patch.webhookSecret !== undefined && {
          webhookSecret: patch.webhookSecret === null ? null : seal(patch.webhookSecret, id),
          webhookSecretSetAt: patch.webhookSecret === null ? null : new Date(),
        }),
      })
      .where(eq(s.taskSources.id, id))
      .returning(publicColumns);
    return present(row);
  });
}

/** Makes the source due. A sync already running is not doubled: the next one starts after it. */
export async function syncTaskSourceNow(id: string) {
  const [source] = await db
    .update(s.taskSources)
    .set({ nextSyncAt: dsql`now()` })
    .where(
      and(
        eq(s.taskSources.id, id),
        ne(s.taskSources.kind, 'local'),
        isNull(s.taskSources.archivedAt),
      ),
    )
    .returning({ id: s.taskSources.id });
  if (!source) throw new NotFoundError('Task source not found or archived');
}

/**
 * Picks items of a source; the next sync reads them and keeps them up to date, whether or not they
 * match its filter. Picking one again changes nothing.
 */
export async function importTaskSourceItems(id: string, raw: unknown) {
  const externalIds = [...new Set(taskSourceImportSchema.parse(raw).externalIds)];
  return db.transaction(async (tx) => {
    const [source] = await tx
      .select({ kind: s.taskSources.kind, archivedAt: s.taskSources.archivedAt })
      .from(s.taskSources)
      .where(eq(s.taskSources.id, id))
      .for('update');
    if (!source || source.kind === 'local') throw new NotFoundError('Task source not found');
    if (source.archivedAt) throw new ConflictError('Restore this tracker before importing from it');
    const added = await tx
      .insert(s.taskSourceItems)
      .values(externalIds.map((externalId) => ({ sourceId: id, externalId })))
      .onConflictDoNothing()
      .returning({ externalId: s.taskSourceItems.externalId });
    if (added.length) {
      // shortcut: no way to un-pick yet, so the cap is per source for good.
      const total = await tx.$count(s.taskSourceItems, eq(s.taskSourceItems.sourceId, id));
      if (total > PICK_LIMIT) throw new Error(`A tracker holds at most ${PICK_LIMIT} picked items`);
      await tx
        .update(s.taskSources)
        .set({ nextSyncAt: dsql`now()` })
        .where(eq(s.taskSources.id, id));
    }
    return { added: added.length };
  });
}
