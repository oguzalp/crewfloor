import { randomBytes } from 'node:crypto';
import { and, eq, isNull, sql as dsql } from 'drizzle-orm';
import { config } from './config.js';
import { db, type Tx } from './db.js';
import { equal, hashToken } from './auth.js';
import { NotFoundError } from './agents.js';
import * as s from './schema.js';

/** The caller of a `/runner/*` route, set by `requireAuth` (#67). */
export type CallingRunner = { id: string; isDefault: boolean };

/** A fresh runner credential: `cf_run_` + 32 random bytes; only its hash is stored. */
export function mintRunnerToken() {
  const token = `cf_run_${randomBytes(32).toString('base64url')}`;
  return { token, hash: hashToken(token), prefix: token.slice(0, 12) };
}

/** The live runner a bearer belongs to: RUNNER_TOKEN is the env runner, `cf_run_` a minted one. */
export async function resolveRunner(bearer: string): Promise<CallingRunner | undefined> {
  const which =
    config.runnerToken && equal(bearer, config.runnerToken)
      ? isNull(s.runners.tokenHash)
      : bearer.startsWith('cf_run_')
        ? eq(s.runners.tokenHash, hashToken(bearer))
        : undefined;
  if (!which) return undefined;
  const [row] = await db
    .select({ id: s.runners.id, isDefault: s.runners.isDefault })
    .from(s.runners)
    .where(and(which, isNull(s.runners.revokedAt)));
  return row;
}

// Deny by default: a non-default runner runs its projects' work and reports nothing host-level.
// #55: it also reports its own projects' files and the connection tests sent to it (#158: and the
// project folders it was told to make); those routes keep the report to what the runner owns.
// #17: and what its extensions found on it. #269: and it downloads the runner of this build.
const projectRunnerPaths =
  /^\/runner\/(heartbeat|bundle|commands|commands\/[^/]+\/ack|events|projects|projects\/[0-9a-f-]{36}\/folder|project-files|extensions(?:\/[\w-]+)+|connections\/[0-9a-f-]{36}\/test)$/;
export const runnerMayCall = (runner: CallingRunner, path: string) =>
  runner.isDefault || projectRunnerPaths.test(path.toLowerCase().replace(/\/+$/, ''));

/** Whether a command's target is this runner: explicit, else its run's project, else the default. */
export const commandForRunner = (runnerId: string) =>
  dsql`COALESCE(${s.commands.runnerId},
    (SELECT p.runner_id FROM runs r JOIN projects p ON p.id = r.project_id WHERE r.id = ${s.commands.runId}),
    (SELECT id FROM runners WHERE is_default)) = ${runnerId}`;

export type RunnerReport = {
  lastSeen?: string;
  connections?: Record<string, boolean>;
  projectRoots?: string[];
  sealKey?: { keyId: string };
};

/**
 * The last heartbeat of each live runner.
 * shortcut: the default runner's is read from its `settings.runner` mirror, which the web and older
 * suites read and write; read `runners.health` for all once the web has a per-runner view.
 */
export async function runnerReports(tx: Tx | typeof db = db) {
  const rows = await tx
    .select({ id: s.runners.id, isDefault: s.runners.isDefault, health: s.runners.health })
    .from(s.runners)
    .where(isNull(s.runners.revokedAt));
  const [mirror] = await tx.select().from(s.settings).where(eq(s.settings.key, 'runner'));
  return new Map(
    rows.map((r) => [r.id, ((r.isDefault ? mirror?.value : r.health) ?? {}) as RunnerReport]),
  );
}

/** A runner a project may be bound to: it exists and is not revoked. */
export async function assertLiveRunner(id: string) {
  const [row] = await db
    .select({ id: s.runners.id })
    .from(s.runners)
    .where(and(eq(s.runners.id, id), isNull(s.runners.revokedAt)));
  if (!row) throw new Error('Choose a runner that exists and is not revoked');
}

/** The runner of a project it makes the folder for (default: the default runner), and its roots. */
export async function projectRunner(tx: Tx, id?: string) {
  if (id) await assertLiveRunner(id);
  const [runner] = await tx
    .select({ id: s.runners.id })
    .from(s.runners)
    .where(id ? eq(s.runners.id, id) : eq(s.runners.isDefault, true));
  if (!runner) throw new NotFoundError('Runner not found');
  return { id: runner.id, roots: (await runnerReports(tx)).get(runner.id)?.projectRoots };
}
