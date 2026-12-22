import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import {
  linkTargets,
  redact,
  taskLinkImportSchema,
  taskSourceInputSchema,
  trackerDiscoverSchema,
  trackerKindSchema,
  trackerSearchSchema,
  trackerQueryCommandSchema,
  trackerQueryResultSchema,
  type TrackerKind,
  type TrackerQuery,
} from '@crewfloor/shared';
import { db } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { runnerOnline } from './service.js';
import { importTaskSourceItems, requireConnection } from './task-source-config.js';

/**
 * Request and reply over the command channel (#221): only the runner can use the key, so it asks the
 * tracker and posts the answer back. The answer is held in memory for the waiting request only.
 */
export const trackerQueryRoutes = Router();
type Result = z.output<typeof trackerQueryResultSchema>;
const waiting = new Map<string, (result: Result) => void>();
export const queryTimeout = { ms: 15_000 };

type Reply = { status: number; error: string } | { status: 200; result: Result };

async function runQuery(
  kind: TrackerKind,
  connectionId: string,
  query: TrackerQuery,
): Promise<Reply> {
  await db.transaction((tx) => requireConnection(tx, kind, connectionId));
  const [health] = await db.select().from(s.settings).where(eq(s.settings.key, 'runner'));
  if (!runnerOnline(health?.value as { lastSeen?: string } | undefined))
    return { status: 503, error: 'The runner is offline' };
  const [c] = await db.select().from(s.connections).where(eq(s.connections.id, connectionId));
  const payload = trackerQueryCommandSchema.parse({
    connection: {
      name: c.name,
      kind: c.kind,
      appId: c.appId,
      credentialRef: c.credentialRef,
      sealed: c.sealedSecret,
      keyId: c.keyId,
      credentialSource: c.credentialSource,
    },
    query,
  });
  const commandId = randomUUID();
  let timer: NodeJS.Timeout | undefined;
  const answer = new Promise<Result | null>((resolve) => {
    waiting.set(commandId, resolve);
    timer = setTimeout(() => resolve(null), queryTimeout.ms);
  });
  try {
    await db.insert(s.commands).values({ id: commandId, type: 'tracker.discover', payload });
    const result = await answer;
    if (!result) {
      // Nobody waits any more, so a command the runner never took is removed.
      await db
        .delete(s.commands)
        .where(and(eq(s.commands.id, commandId), eq(s.commands.status, 'pending')));
      return { status: 504, error: 'The runner did not answer in time' };
    }
    if (result.error) return { status: 502, error: redact(result.error) };
    return { status: 200, result };
  } finally {
    clearTimeout(timer);
    waiting.delete(commandId);
  }
}

async function ask(res: Response, kind: TrackerKind, connectionId: string, query: TrackerQuery) {
  const reply = await runQuery(kind, connectionId, query);
  if ('result' in reply) res.json(reply.result);
  else res.status(reply.status).json({ error: reply.error });
}

trackerQueryRoutes.post('/task-sources/discover', async (req, res) => {
  const { connectionId, ...query } = trackerDiscoverSchema.parse(req.body);
  await ask(res, query.kind, connectionId, { op: 'discover', ...query });
});

// Validated exactly as a save is, so a config that previews can be saved.
trackerQueryRoutes.post('/task-sources/preview', async (req, res) => {
  const input = taskSourceInputSchema.parse({ ...req.body, name: 'preview' });
  await ask(res, input.kind, input.connectionId, {
    op: 'preview',
    kind: input.kind,
    config: input.config,
  });
});

// Searches a saved source's whole container, for picking items to import.
trackerQueryRoutes.post('/task-sources/:id/search', async (req, res) => {
  const id = z.guid().parse(req.params.id);
  const search = trackerSearchSchema.parse(req.body);
  const [source] = await db.select().from(s.taskSources).where(eq(s.taskSources.id, id));
  if (!source || source.kind === 'local' || !source.connectionId)
    throw new NotFoundError('Task source not found');
  const kind = trackerKindSchema.parse(source.kind);
  await ask(res, kind, source.connectionId, {
    op: 'search',
    kind,
    config: source.config as Record<string, unknown>,
    ...search,
  });
});

/**
 * Imports what a pasted link or key names. Each source that could hold it asks the runner in turn;
 * one that fails does not stop the next, and its error is shown if none has the item.
 */
trackerQueryRoutes.post('/task-imports', async (req, res) => {
  const { link } = taskLinkImportSchema.parse(req.body);
  const sources = await db.select().from(s.taskSources).orderBy(s.taskSources.createdAt);
  const targets = linkTargets(
    link,
    sources.map((x) => ({
      id: x.id,
      kind: x.kind,
      config: x.config as Record<string, unknown>,
    })),
  );
  if (!targets) return res.status(400).json({ error: 'That is not an issue link or key' });
  let failure = { status: 404, error: 'No tracker here holds that item' };
  for (const { sourceId, ref } of targets) {
    const source = sources.find((x) => x.id === sourceId)!;
    if (!source.connectionId) continue;
    const kind = trackerKindSchema.parse(source.kind);
    const config = source.config as Record<string, unknown>;
    const reply = await runQuery(kind, source.connectionId, { op: 'lookup', kind, config, ref });
    if (!('result' in reply)) {
      failure = reply;
      // Without a runner no other source can answer either.
      if (reply.status !== 502) break;
      continue;
    }
    const [task] = reply.result.tasks ?? [];
    if (!task) continue;
    const { added } = await importTaskSourceItems(sourceId, { externalIds: [task.externalId] });
    const { title, externalId } = task;
    return res.status(202).json({ sourceId, sourceName: source.name, externalId, title, added });
  }
  res.status(failure.status).json({ error: failure.error });
});

// A reply for a request that gave up (or for another API process) is dropped.
trackerQueryRoutes.post('/runner/tracker-queries/:id', (req, res) => {
  const result = trackerQueryResultSchema.parse(req.body);
  waiting.get(z.guid().parse(req.params.id))?.(result);
  res.json({ ok: true });
});
