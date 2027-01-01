import { randomInt } from 'node:crypto';
import { Router } from 'express';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { runnerSetupSchema, type RunnerSetupCode } from '@crewfloor/shared';
import { NotFoundError } from './agents.js';
import { attemptLimiter, hashToken } from './auth.js';
import { tooMany } from './auth-routes.js';
import { config } from './config.js';
import { db } from './db.js';
import { ConflictError, UnauthorizedError } from './errors.js';
import { installScript, runnerBundle, runnerVersion } from './runner-bundle.js';
import { mintRunnerToken } from './runners.js';
import * as s from './schema.js';

const CODE_MS = 15 * 60_000;
// No 0/O, 1/I/L or U: a code may be read from one screen and typed on another. About 58 bits.
const LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
export const mintSetupCode = () =>
  [0, 1, 2]
    .map(() => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join(''))
    .join('-');

/** The runner of `RUNNER_TOKEN` has its token in `.env`; without that variable it may get one. */
export const canSetUp = (row: { tokenHash: string | null; revokedAt: Date | null }) =>
  !row.revokedAt && (!!row.tokenHash || !config.runnerToken);

/** A new code for a runner; an earlier one stops working. Its token stays until the code is used. */
export async function createSetupCode(
  id: string,
  userId: string | null = null,
): Promise<RunnerSetupCode> {
  const [row] = await db.select().from(s.runners).where(eq(s.runners.id, id));
  if (!row) throw new NotFoundError('Runner not found');
  if (row.revokedAt) throw new ConflictError('This runner is revoked; add a new one');
  if (!canSetUp(row))
    throw new ConflictError('This runner comes from RUNNER_TOKEN in .env and needs no setup');
  const code = mintSetupCode();
  const expiresAt = new Date(Date.now() + CODE_MS);
  await db
    .update(s.runners)
    .set({
      setupCodeHash: hashToken(code),
      setupExpiresAt: expiresAt,
      // #272: another person may put it on a machine with their own sign-in.
      ...(row.signInOwnerId !== userId ? { signInOwnerId: null } : {}),
    })
    .where(eq(s.runners.id, id));
  return { code, expiresAt: expiresAt.toISOString() };
}

/** Trades a code for the runner's new token. One statement, so two uses at once cannot both win. */
export async function redeemSetupCode(code: string) {
  const { token, hash, prefix } = mintRunnerToken();
  const [row] = await db
    .update(s.runners)
    .set({ tokenHash: hash, prefix, setupCodeHash: null, setupExpiresAt: null })
    .where(
      and(
        eq(s.runners.setupCodeHash, hashToken(code.trim().toUpperCase())),
        gt(s.runners.setupExpiresAt, new Date()),
        isNull(s.runners.revokedAt),
      ),
    )
    .returning({ name: s.runners.name });
  if (!row)
    throw new UnauthorizedError(
      'This setup code was used or has expired; get a new command in Settings > Runners',
    );
  return { name: row.name, token };
}

const attempts = attemptLimiter(10, 60_000);

/** Mounted before `requireAuth`: a machine that is being set up has only its code. */
export const publicRunnerRoutes = Router();
publicRunnerRoutes.get('/runner/install.sh', async (_req, res) => {
  res.type('text/x-shellscript').send(await installScript());
});
publicRunnerRoutes.post('/runner/setup', async (req, res) => {
  const ip = req.ip || 'local';
  if (attempts.blocked(ip)) return tooMany(res);
  const { code } = runnerSetupSchema.parse(req.body);
  // Counted before the code is checked, so requests sent at once are limited too.
  attempts.fail(ip);
  const result = await redeemSetupCode(code);
  attempts.clear(ip);
  res.json(result);
});

/** Mounted after `requireAuth`, which asks for a runner's token. */
export const runnerBundleRoutes = Router();
runnerBundleRoutes.get('/runner/bundle', async (_req, res) => {
  res.set('x-runner-version', await runnerVersion());
  res.type('application/gzip').send(await runnerBundle());
});
