import { createHash } from 'node:crypto';
import { and, asc, count, eq, inArray, isNull, lt, or, sql as dsql, sum } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import {
  detectMime,
  isInlineImage,
  MAX_IMAGES_PER_RUN,
  redact,
  RUN_IMAGE_MAX_BYTES,
  RUN_IMAGES_MAX_BYTES,
  runImageUploadSchema,
} from '@crewfloor/shared';
import { NotFoundError } from './agents.js';
import { db } from './db.js';
import { ConflictError } from './errors.js';
import type { PlatformRun } from './platform-token.js';
import * as s from './schema.js';

/** #284: pictures a run's tools returned, shown in the run and removed with its events. */

const MB = 1024 * 1024;

function parseMeta(header: string | undefined) {
  let raw: unknown;
  try {
    raw = JSON.parse(decodeURIComponent(header ?? ''));
  } catch {
    throw new Error('The picture details are missing or damaged');
  }
  return runImageUploadSchema.parse(raw);
}

/** Stores one picture of a tool call; the same one again answers with the row it already has. */
export async function addRunImage(run: PlatformRun, header: string | undefined, body: unknown) {
  const meta = parseMeta(header);
  if (!Buffer.isBuffer(body) || !body.length) throw new Error('The picture is empty');
  if (body.length > RUN_IMAGE_MAX_BYTES)
    throw new Error(`A picture can be at most ${RUN_IMAGE_MAX_BYTES / MB} MB`);
  if (createHash('sha256').update(body).digest('hex') !== meta.sha256)
    throw new Error('The picture was damaged on its way');
  const mime = detectMime(body, '');
  if (!isInlineImage(mime)) throw new Error('Only PNG, JPEG, GIF and WebP pictures are kept');
  const images = s.runImages;
  return db.transaction(async (tx) => {
    // One upload at a time per run, so its limits hold under parallel calls.
    await tx.execute(
      dsql`SELECT pg_advisory_xact_lock(hashtextextended(${`run-image:${run.id}`}, 0))`,
    );
    const [known] = await tx
      .select({ id: images.id })
      .from(images)
      .where(
        and(
          eq(images.runId, run.id),
          eq(images.toolCallId, meta.toolCallId),
          eq(images.sha256, meta.sha256),
        ),
      );
    if (known) return known;
    const [kept] = await tx
      .select({ n: count(), bytes: sum(images.size).mapWith(Number) })
      .from(images)
      .where(eq(images.runId, run.id));
    if (kept!.n >= MAX_IMAGES_PER_RUN)
      throw new ConflictError(`this run already has ${MAX_IMAGES_PER_RUN} pictures, the most kept`);
    if ((kept!.bytes ?? 0) + body.length > RUN_IMAGES_MAX_BYTES)
      throw new ConflictError(
        `the pictures of this run reached ${RUN_IMAGES_MAX_BYTES / MB} MB, the most kept`,
      );
    const [added] = await tx
      .insert(images)
      .values({
        runId: run.id,
        toolCallId: meta.toolCallId,
        name: meta.name ? redact(meta.name) : null,
        page: meta.page ? redact(meta.page) : null,
        mime,
        size: body.length,
        sha256: meta.sha256,
        content: body,
      })
      .returning({ id: images.id });
    return added!;
  });
}

/** A run's pictures in the order they were taken; `content` is never selected here. */
export const listRunImages = (runId: string) =>
  db
    .select({
      id: s.runImages.id,
      name: s.runImages.name,
      page: s.runImages.page,
      mime: s.runImages.mime,
      size: s.runImages.size,
      createdAt: s.runImages.createdAt,
    })
    .from(s.runImages)
    .where(eq(s.runImages.runId, runId))
    .orderBy(asc(s.runImages.createdAt), asc(s.runImages.id));

/**
 * Removes the events and pictures of finished runs, and events without a run, that are older than
 * `days`. In one transaction, so no picture outlives the events that show it.
 */
export async function pruneRunEvents(days: number) {
  const old = dsql`now() - make_interval(days => ${days})`;
  await db.transaction(async (tx) => {
    const finished = tx
      .select({ id: s.runs.id })
      .from(s.runs)
      .where(inArray(s.runs.status, ['completed', 'failed', 'cancelled', 'interrupted']));
    await tx
      .delete(s.events)
      .where(
        and(lt(s.events.at, old), or(isNull(s.events.runId), inArray(s.events.runId, finished))),
      );
    const removed = await tx
      .delete(s.runImages)
      .where(and(lt(s.runImages.createdAt, old), inArray(s.runImages.runId, finished)))
      .returning({ runId: s.runImages.runId });
    const ids = [...new Set(removed.map((r) => r.runId))];
    if (ids.length)
      await tx.update(s.runs).set({ imagesRemovedAt: new Date() }).where(inArray(s.runs.id, ids));
  });
}

export const runImageRoutes = Router();
// Tools return these bytes: only the four picture types are stored, and nothing in them can run.
runImageRoutes.get('/run-images/:id/content', async (req, res) => {
  const [image] = await db
    .select({ mime: s.runImages.mime, content: s.runImages.content })
    .from(s.runImages)
    .where(eq(s.runImages.id, z.guid().parse(req.params.id)));
  if (!image) throw new NotFoundError('This picture is no longer kept');
  res.type(image.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  // A picture never changes under its id.
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.send(image.content);
});
