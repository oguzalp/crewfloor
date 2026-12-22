import { Router } from 'express';
import { z } from 'zod';
import {
  defaultProjectPath,
  newProjectSchema,
  projectCreateCommandSchema,
  projectFolderResultSchema,
  redact,
} from '@crewfloor/shared';
import { and, desc, eq, sql as dsql } from 'drizzle-orm';
import { db } from './db.js';
import { NotFoundError } from './agents.js';
import { startProjectCeo } from './ceo-start.js';
import { ConflictError } from './errors.js';
import { assertLiveRunner, runnerReports } from './runners.js';
import * as s from './schema.js';

/**
 * #158: the project, its first goal and the command that makes its folder, all or nothing. The
 * project stays `creating`, and refuses runs, until the runner answers.
 */
export async function createNewProject(raw: unknown) {
  const input = newProjectSchema.parse(raw);
  if (input.runnerId) await assertLiveRunner(input.runnerId);
  return db.transaction(async (tx) => {
    const [runner] = await tx
      .select({ id: s.runners.id })
      .from(s.runners)
      .where(input.runnerId ? eq(s.runners.id, input.runnerId) : eq(s.runners.isDefault, true));
    if (!runner) throw new NotFoundError('Runner not found');
    const roots = (await runnerReports(tx)).get(runner.id)?.projectRoots;
    const path = input.path ?? defaultProjectPath(roots, input.name);
    if (!path)
      throw new Error(
        'The runner has not reported its PROJECT_ROOTS yet; start it, or name a folder',
      );
    const [project] = await tx
      .insert(s.projects)
      .values({
        name: input.name,
        path,
        runnerId: runner.id,
        folderStatus: 'creating',
        runInPlace: true,
      })
      .returning();
    if (input.achieve)
      await tx.insert(s.goals).values({
        title: input.achieve.split('\n')[0].slice(0, 200).trim(),
        description: input.achieve,
        projectId: project.id,
      });
    await tx.insert(s.commands).values({
      type: 'project.create',
      runnerId: runner.id,
      payload: projectCreateCommandSchema.parse({
        projectId: project.id,
        name: input.name,
        achieve: input.achieve,
        path,
      }),
    });
    return project;
  });
}

/**
 * Asks the runner again. Allowed while `creating` too: a runner that stopped halfway never answers,
 * and a second command that finds the finished folder reports success.
 */
export async function retryProjectFolder(id: string) {
  return db.transaction(async (tx) => {
    const [project] = await tx.select().from(s.projects).where(eq(s.projects.id, id)).for('update');
    if (!project) throw new NotFoundError('Project not found');
    if (project.folderStatus === 'ready') throw new ConflictError('This project has its folder');
    const [last] = await tx
      .select({ payload: s.commands.payload })
      .from(s.commands)
      .where(
        and(
          eq(s.commands.type, 'project.create'),
          dsql`${s.commands.payload}->>'projectId' = ${id}`,
        ),
      )
      .orderBy(desc(s.commands.createdAt))
      .limit(1);
    if (!last) throw new ConflictError('Remove this project and add it again');
    await tx
      .insert(s.commands)
      .values({ type: 'project.create', runnerId: project.runnerId, payload: last.payload });
    const [row] = await tx
      .update(s.projects)
      .set({ folderStatus: 'creating', folderError: null })
      .where(eq(s.projects.id, id))
      .returning();
    return row;
  });
}

export const newProjectRoutes = Router();
const uuid = (raw: unknown) => z.guid().parse(raw);

newProjectRoutes.post('/projects/new', async (req, res) => {
  res.status(201).json(await createNewProject(req.body));
});
newProjectRoutes.post('/projects/:id/create-folder', async (req, res) => {
  res.status(202).json(await retryProjectFolder(uuid(req.params.id)));
});

// Only the runner the command went to may answer it. A project that is ready stays ready: a late
// answer to an earlier command cannot take the folder away again.
newProjectRoutes.post('/runner/projects/:id/folder', async (req, res) => {
  const id = uuid(req.params.id);
  const { commandId, error } = projectFolderResultSchema.parse(req.body);
  const [changed] = await db
    .update(s.projects)
    .set({
      folderStatus: error === null ? 'ready' : 'failed',
      folderError: error === null ? null : redact(error).slice(0, 1000),
      folderCheckedAt: new Date(),
    })
    .where(
      and(
        eq(s.projects.id, id),
        dsql`${s.projects.folderStatus} <> 'ready'`,
        dsql`EXISTS (SELECT 1 FROM commands m WHERE m.id = ${commandId}
          AND m.type = 'project.create' AND m.payload->>'projectId' = ${id}
          AND m.runner_id = ${req.runner!.id})`,
      ),
    )
    .returning({ status: s.projects.folderStatus });
  if (changed?.status === 'ready') await startProjectCeo(id);
  res.json({ ok: true });
});
