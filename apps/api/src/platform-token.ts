import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { terminal } from '@crewfloor/shared';
import { db } from './db.js';
import { ForbiddenError, UnauthorizedError } from './errors.js';
import * as s from './schema.js';

export type PlatformRun = typeof s.runs.$inferSelect;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** A fresh run capability token (#47): the runner gets the token, `runs.input` keeps only its hash. */
export function mintPlatformToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

/**
 * The run the token was minted for, while it is active. A wrong or missing token, another run's
 * token or a run never dispatched is 401; a finished run's token is 403 (it never comes back).
 */
export async function authorizeRun(runId: string, token: string | undefined): Promise<PlatformRun> {
  const [run] = await db.select().from(s.runs).where(eq(s.runs.id, runId));
  const stored = (run?.input as { platformTokenHash?: unknown } | undefined)?.platformTokenHash;
  const given = Buffer.from(hashToken(token ?? ''));
  if (
    !run ||
    !token ||
    typeof stored !== 'string' ||
    stored.length !== given.length ||
    !timingSafeEqual(Buffer.from(stored), given)
  )
    throw new UnauthorizedError('Invalid run token');
  if (terminal(run.status))
    throw new ForbiddenError('This run has finished; its platform token is no longer valid');
  return run;
}
