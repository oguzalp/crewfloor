import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { and, count, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import {
  runnerCreateSchema,
  runnerUpdateSchema,
  type CreatedRunner,
  type Runner,
} from '@crewfloor/shared';
import { config } from './config.js';
import { db } from './db.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';
import { ingest, runnerOnline } from './service.js';
import { assertLiveRunner, mintRunnerToken, runnerReports } from './runners.js';
import { canSetUp, createSetupCode } from './runner-setup.js';
import * as s from './schema.js';

const activeStatuses = ['dispatching', 'running', 'waiting_approval'];
type RunnerRow = typeof s.runners.$inferSelect;
const runnerId = (raw: string) => z.guid().parse(raw);

type Viewer = { userId: string; owner?: string | null };
/** #272: only a hosted control plane asks whose sign-in it is. */
function signIn(row: RunnerRow, { userId, owner }: Viewer): Pick<Runner, 'signIn' | 'signInOwner'> {
  if (!config.hosted) return { signIn: null, signInOwner: null };
  if (!row.signInOwnerId) return { signIn: 'off', signInOwner: null };
  return { signIn: row.signInOwnerId === userId ? 'mine' : 'other', signInOwner: owner ?? null };
}

function view(
  row: RunnerRow,
  report: Record<string, unknown> | undefined,
  projectCount: number,
  viewer: Viewer,
) {
  const health = (row.health ?? {}) as {
    providers?: Record<string, unknown>;
    protocolVersion?: number;
    projectRoots?: string[];
  };
  const runner: Runner = {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    isDefault: row.isDefault,
    online: !!report && runnerOnline(report as { lastSeen?: string }),
    lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
    projectCount,
    protocolVersion: health.protocolVersion ?? null,
    providers: health.providers ?? {},
    projectRoots: health.projectRoots ?? [],
    canSetUp: canSetUp(row),
    setupPending: !!row.setupExpiresAt && row.setupExpiresAt > new Date(),
    ...signIn(row, viewer),
  };
  return runner;
}

/** #67: admin-only writes (roles.ts). A token is returned once, at create; never a hash. */
export const runnerRoutes = Router();

runnerRoutes.get('/runners', async (req, res) => {
  const [rows, reports, counts] = await Promise.all([
    db
      .select({ runner: s.runners, owner: s.users.username })
      .from(s.runners)
      .leftJoin(s.users, eq(s.users.id, s.runners.signInOwnerId))
      .orderBy(s.runners.createdAt),
    runnerReports(),
    db
      .select({ runnerId: s.projects.runnerId, n: count() })
      .from(s.projects)
      .groupBy(s.projects.runnerId),
  ]);
  const projects = new Map(counts.map((c) => [c.runnerId, c.n]));
  const userId = req.user!.id;
  res.json(
    rows.map(({ runner: r, owner }) =>
      view(r, reports.get(r.id), projects.get(r.id) ?? 0, { userId, owner }),
    ),
  );
});

runnerRoutes.post('/runners', async (req, res) => {
  const { name } = runnerCreateSchema.parse(req.body);
  const { token, hash, prefix } = mintRunnerToken();
  const [row] = await db
    .insert(s.runners)
    .values({ workspaceId: req.user!.workspaceId, name, tokenHash: hash, prefix })
    .returning();
  const created: CreatedRunner = {
    runner: view(row, undefined, 0, { userId: req.user!.id }),
    token,
  };
  res.status(201).json(created);
});

/** #272: a person switches on only their own sign-in; anyone who may edit a runner can switch it off. */
async function updateRunner(
  id: string,
  { name, signIn }: z.infer<typeof runnerUpdateSchema>,
  userId: string,
) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(s.runners).where(eq(s.runners.id, id)).for('update');
    if (!row) throw new NotFoundError('Runner not found');
    if (signIn === 'mine' && row.signInOwnerId && row.signInOwnerId !== userId)
      throw new ConflictError("This runner uses another person's sign-ins; switch them off first");
    await tx
      .update(s.runners)
      .set({
        name: name ?? row.name,
        ...(signIn && { signInOwnerId: signIn === 'mine' ? userId : null }),
      })
      .where(eq(s.runners.id, id));
  });
}

runnerRoutes.patch('/runners/:id', async (req, res) => {
  const input = runnerUpdateSchema.parse(req.body);
  await updateRunner(runnerId(req.params.id), input, req.user!.id);
  res.json({ ok: true });
});

/** #269: the code of a setup command, shown once. */
runnerRoutes.post('/runners/:id/setup-code', async (req, res) => {
  res.status(201).json(await createSetupCode(runnerId(req.params.id), req.user!.id));
});

runnerRoutes.post('/runners/:id/default', async (req, res) => {
  const id = runnerId(req.params.id);
  await db.transaction(async (tx) => {
    await tx.update(s.runners).set({ isDefault: false }).where(eq(s.runners.isDefault, true));
    const [moved] = await tx
      .update(s.runners)
      .set({ isDefault: true })
      .where(and(eq(s.runners.id, id), isNull(s.runners.revokedAt)))
      .returning({ id: s.runners.id });
    // Throwing rolls back, so the old default stays.
    if (!moved) throw new NotFoundError('Runner not found or revoked');
  });
  res.json({ ok: true });
});

/**
 * Refuses the credential from the next request and ends each active run of its projects
 * `interrupted` through ingest(), as a runner-reported interruption would. Never replayed.
 */
runnerRoutes.post('/runners/:id/revoke', async (req, res) => {
  const id = runnerId(req.params.id);
  const [row] = await db.select().from(s.runners).where(eq(s.runners.id, id));
  if (!row) throw new NotFoundError('Runner not found');
  if (row.isDefault)
    throw new ConflictError(
      'The default runner cannot be revoked; make another runner the default first',
    );
  if (!row.revokedAt)
    await db.update(s.runners).set({ revokedAt: new Date() }).where(eq(s.runners.id, id));
  const active = await db
    .select({ id: s.runs.id })
    .from(s.runs)
    .innerJoin(s.projects, eq(s.projects.id, s.runs.projectId))
    .where(and(eq(s.projects.runnerId, id), inArray(s.runs.status, activeStatuses)));
  let failed = 0;
  // One at a time, so one failure leaves the others interrupted.
  for (const run of active)
    await ingest({
      id: randomUUID(),
      runId: run.id,
      sourceId: `runner-revoke:${id}:${run.id}`,
      sequence: 0,
      type: 'status',
      data: { status: 'interrupted', error: 'Runner revoked; review its worktree before retrying' },
      at: new Date().toISOString(),
    }).catch((e: unknown) => {
      failed++;
      console.error(
        'Revoke could not interrupt a run:',
        e instanceof Error ? e.message : 'unknown',
      );
    });
  res.json({ ok: true, interrupted: active.length - failed, failed });
});

/**
 * Deletes a runner, and with it its credential. Runs and spend hang on projects, never on a runner,
 * so one without projects takes no history along; one with projects (archived ones too) is refused.
 */
export async function deleteRunner(id: string) {
  await db.transaction(async (tx) => {
    // The row lock holds off a project or command that is being bound to it meanwhile.
    const [row] = await tx.select().from(s.runners).where(eq(s.runners.id, id)).for('update');
    if (!row) throw new NotFoundError('Runner not found');
    if (row.isDefault)
      throw new ConflictError(
        'The default runner cannot be deleted; make another runner the default first',
      );
    // RUNNER_TOKEN has no other row to sign in with, and Add runner cannot make this one again.
    if (!row.tokenHash)
      throw new ConflictError('This runner comes from RUNNER_TOKEN in .env and cannot be deleted');
    const bound = await tx
      .select({ name: s.projects.name, archivedAt: s.projects.archivedAt })
      .from(s.projects)
      .where(eq(s.projects.runnerId, id))
      .orderBy(s.projects.name);
    if (bound.length) {
      const named = bound.slice(0, 3).map((p) => p.name + (p.archivedAt ? ' (archived)' : ''));
      if (bound.length > 3) named.push(`${bound.length - 3} more`);
      throw new ConflictError(
        `Projects still use this runner: ${named.join(', ')}. Choose another runner for them in Settings → Projects first`,
      );
    }
    // Commands sent to it by id (history discovery, tests): without it they would fall to the default.
    await tx.delete(s.commands).where(eq(s.commands.runnerId, id));
    await tx.delete(s.runners).where(eq(s.runners.id, id));
  });
}

runnerRoutes.delete('/runners/:id', async (req, res) => {
  await deleteRunner(runnerId(req.params.id));
  res.json({ ok: true });
});

/** A project moves to a live runner only while none of its runs is active (#67). */
export async function assertRebindable(projectId: string, target: string) {
  await assertLiveRunner(target);
  const [project] = await db.select().from(s.projects).where(eq(s.projects.id, projectId));
  if (project && project.folderStatus !== 'ready')
    throw new ConflictError("This project's folder is not there yet; wait for it before moving it");
  const [busy] = await db
    .select({ id: s.runs.id })
    .from(s.runs)
    .where(and(eq(s.runs.projectId, projectId), inArray(s.runs.status, activeStatuses)))
    .limit(1);
  if (busy)
    throw new ConflictError('This project has active runs; wait for them to end before moving it');
}
