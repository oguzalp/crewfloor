import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { and, count, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { runnerCreateSchema, type CreatedRunner, type Runner } from '@crewfloor/shared';
import { db } from './db.js';
import { NotFoundError } from './agents.js';
import { ConflictError } from './errors.js';
import { ingest, runnerOnline } from './service.js';
import { assertLiveRunner, mintRunnerToken, runnerReports } from './runners.js';
import * as s from './schema.js';

const activeStatuses = ['dispatching', 'running', 'waiting_approval'];
type RunnerRow = typeof s.runners.$inferSelect;
const runnerId = (raw: string) => z.guid().parse(raw);

function view(row: RunnerRow, report: Record<string, unknown> | undefined, projectCount: number) {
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
  };
  return runner;
}

/** #67: admin-only writes (roles.ts). A token is returned once, at create; never a hash. */
export const runnerRoutes = Router();

runnerRoutes.get('/runners', async (_req, res) => {
  const [rows, reports, counts] = await Promise.all([
    db.select().from(s.runners).orderBy(s.runners.createdAt),
    runnerReports(),
    db
      .select({ runnerId: s.projects.runnerId, n: count() })
      .from(s.projects)
      .groupBy(s.projects.runnerId),
  ]);
  const projects = new Map(counts.map((c) => [c.runnerId, c.n]));
  res.json(rows.map((r) => view(r, reports.get(r.id), projects.get(r.id) ?? 0)));
});

runnerRoutes.post('/runners', async (req, res) => {
  const { name } = runnerCreateSchema.parse(req.body);
  const { token, hash, prefix } = mintRunnerToken();
  const [row] = await db
    .insert(s.runners)
    .values({ workspaceId: req.user!.workspaceId, name, tokenHash: hash, prefix })
    .returning();
  const created: CreatedRunner = { runner: view(row, undefined, 0), token };
  res.status(201).json(created);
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
