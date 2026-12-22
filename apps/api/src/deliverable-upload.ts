import { createHash, randomUUID } from 'node:crypto';
import { and, count, desc, eq, isNull, sql as dsql } from 'drizzle-orm';
import {
  DELIVERABLE_MAX_BYTES,
  deliverableUploadSchema,
  detectMime,
  MAX_DELIVERABLES_PER_RUN,
  redact,
} from '@crewfloor/shared';
import { db } from './db.js';
import { ConflictError } from './errors.js';
import { platformMessage } from './platform.js';
import type { PlatformRun } from './platform-token.js';
import * as s from './schema.js';

function parseMeta(header: string | undefined) {
  let raw: unknown;
  try {
    raw = JSON.parse(decodeURIComponent(header ?? ''));
  } catch {
    throw new Error('The file details are missing or damaged');
  }
  return deliverableUploadSchema.parse(raw);
}

/**
 * #159: stores a file the run hands over. The same name on the same task (or, without a task, on
 * the same run) is a new version that waits for a person again; the same content adds nothing.
 * The bytes are stored as they came: a file is never redacted, only its title and event are.
 */
export async function addDeliverable(run: PlatformRun, header: string | undefined, body: unknown) {
  const meta = parseMeta(header);
  if (!Buffer.isBuffer(body) || !body.length) throw new Error('The file is empty');
  if (body.length > DELIVERABLE_MAX_BYTES) throw new Error('A deliverable can be at most 10 MB');
  if (createHash('sha256').update(body).digest('hex') !== meta.sha256)
    throw new Error('The file was damaged on its way; add it again');
  const owner = run.taskId
    ? eq(s.deliverables.taskId, run.taskId)
    : and(isNull(s.deliverables.taskId), eq(s.deliverables.runId, run.id));
  return db.transaction(async (tx) => {
    // One upload at a time per owner, so versions and the run's limit hold under parallel calls.
    await tx.execute(
      dsql`SELECT pg_advisory_xact_lock(hashtextextended(${`deliverable:${run.taskId ?? run.id}`}, 0))`,
    );
    const [last] = await tx
      .select({ version: s.deliverables.version, sha256: s.deliverables.sha256 })
      .from(s.deliverables)
      .where(and(owner, eq(s.deliverables.name, meta.name)))
      .orderBy(desc(s.deliverables.version))
      .limit(1);
    if (last?.sha256 === meta.sha256)
      return { name: meta.name, version: last.version, unchanged: true };
    const [added] = await tx
      .select({ n: count() })
      .from(s.deliverables)
      .where(eq(s.deliverables.runId, run.id));
    if (added!.n >= MAX_DELIVERABLES_PER_RUN)
      throw new ConflictError(`A run can add at most ${MAX_DELIVERABLES_PER_RUN} deliverables`);
    const version = (last?.version ?? 0) + 1;
    await tx.insert(s.deliverables).values({
      taskId: run.taskId,
      runId: run.id,
      name: meta.name,
      version,
      title: meta.title ? redact(meta.title) : null,
      mime: detectMime(body, meta.name),
      size: body.length,
      sha256: meta.sha256,
      content: body,
    });
    await platformMessage(tx, run.id, `platform:deliverable:${randomUUID()}`, {
      kind: 'deliverable',
      text: `Added deliverable ${meta.name} (version ${version})`,
    });
    return { name: meta.name, version, unchanged: false };
  });
}
