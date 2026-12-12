import type express from 'express';
import { z } from 'zod';
import { eq, lt, sql as dsql } from 'drizzle-orm';
import { db } from './db.js';
import * as s from './schema.js';
import { NotFoundError } from './agents.js';
import { MissingSecretKeyError, seal, tryOpen } from './secret-box.js';
import { hookThrottled } from './request-limits.js';
import {
  deliveryId,
  extractIds,
  header,
  isHookKind,
  notionHandshake,
  parseJson,
  verify,
  type HookKind,
} from './webhook-kinds.js';

type Rejection = 'bad_signature' | 'stale' | 'no_secret';

/** Records why a delivery was refused. The log line names no body or header value. */
async function reject(res: express.Response, sourceId: string, kind: HookKind, why: Rejection) {
  await db
    .update(s.taskSources)
    .set({ webhookLastAt: new Date(), webhookStatus: why })
    .where(eq(s.taskSources.id, sourceId));
  console.warn(`hook ${sourceId} ${kind} ${why}`);
  res.status(401).json({ error: 'Webhook rejected' });
}

/** Answers the trackers' subscription handshakes; true when the request was one. */
async function handshake(
  req: express.Request,
  res: express.Response,
  sourceId: string,
  kind: HookKind,
  raw: Buffer,
) {
  const hookSecret = header(req.headers, 'x-hook-secret');
  // Asana: echo the secret; the admin copies it from Asana's reply into Settings.
  if (kind === 'asana' && hookSecret && !header(req.headers, 'x-hook-signature')) {
    res.set('X-Hook-Secret', hookSecret).status(200).end();
    return true;
  }
  const token =
    kind === 'notion' && !header(req.headers, 'x-notion-signature')
      ? notionHandshake.safeParse(parseJson(raw)).data?.verification_token
      : undefined;
  if (!token) return false;
  let sealed: Buffer;
  try {
    sealed = seal(token, sourceId);
  } catch (e) {
    if (!(e instanceof MissingSecretKeyError)) throw e;
    await reject(res, sourceId, kind, 'no_secret');
    return true;
  }
  // Shown to the admin for Notion's Verify dialog; it never becomes the secret on its own.
  await db
    .update(s.taskSources)
    .set({ webhookPendingToken: sealed })
    .where(eq(s.taskSources.id, sourceId));
  res.status(200).json({ ok: true });
  return true;
}

/**
 * POST /api/v1/hooks/:sourceId (public; #68). Verifies the tracker's signature over the raw body,
 * stores the delivery once, keeps only the external ids it names as a hint for the next sync, and
 * makes the source due. A retry of the same delivery answers 200 and changes nothing.
 */
export async function hookRoute(req: express.Request, res: express.Response) {
  // Counted before any database read, so a flood costs no queries (#54).
  if (hookThrottled(req.ip || 'local', String(req.params.sourceId)))
    return res.set('Retry-After', '60').status(429).json({ error: 'Too many deliveries' });
  const id = z.guid().safeParse(req.params.sourceId);
  const [source] = id.success
    ? await db
        .select({
          kind: s.taskSources.kind,
          secret: s.taskSources.webhookSecret,
          archivedAt: s.taskSources.archivedAt,
        })
        .from(s.taskSources)
        .where(eq(s.taskSources.id, id.data))
    : [];
  // #287: an archived tracker takes no deliveries, like one that does not exist.
  if (!id.success || !source || source.archivedAt || !isHookKind(source.kind))
    throw new NotFoundError('Unknown hook');
  const sourceId = id.data;
  const kind = source.kind;
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (await handshake(req, res, sourceId, kind, raw)) return;
  const secret = tryOpen(source.secret, sourceId);
  const verdict = secret === null ? 'no_secret' : verify(kind, secret, raw, req.headers);
  if (verdict !== 'ok') return reject(res, sourceId, kind, verdict);
  const body = parseJson(raw);
  await db.transaction(async (tx) => {
    const fresh = await tx
      .insert(s.taskSourceDeliveries)
      .values({
        workspaceId: dsql`(SELECT id FROM workspaces ORDER BY created_at LIMIT 1)`,
        sourceId,
        deliveryId: deliveryId(kind, raw, req.headers, body),
        externalIds: extractIds(kind, body),
      })
      .onConflictDoNothing()
      .returning({ sourceId: s.taskSourceDeliveries.sourceId });
    await tx
      .update(s.taskSources)
      .set({
        webhookLastAt: dsql`now()`,
        webhookStatus: 'ok',
        webhookOkAt: dsql`now()`,
        // Only the first copy makes the source due; due collapses to one sync either way.
        ...(fresh.length ? { nextSyncAt: dsql`now()` } : {}),
      })
      .where(eq(s.taskSources.id, sourceId));
  });
  res.status(200).json({ ok: true });
}

/** Deliveries only dedup retries, which trackers stop long before a week. */
export async function pruneDeliveries() {
  await db
    .delete(s.taskSourceDeliveries)
    .where(lt(s.taskSourceDeliveries.receivedAt, dsql`now() - interval '7 days'`));
}
