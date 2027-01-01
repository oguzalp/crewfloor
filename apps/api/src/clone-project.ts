import { Router } from 'express';
import {
  cloneProjectSchema,
  connectionRepo,
  defaultClonePath,
  projectCloneCommandSchema,
} from '@crewfloor/shared';
import { eq } from 'drizzle-orm';
import { db, type Tx } from './db.js';
import { assertCodeHostConnection } from './code-host.js';
import type { Starter } from './own-sign-in.js';
import { projectRunner } from './runners.js';
import * as s from './schema.js';

type Project = typeof s.projects.$inferSelect;

/**
 * The `project.clone` command of a project as it is now, so a Retry uses a changed connection. The
 * key stays sealed or named; only the runner reads it. A connection for another server is refused.
 */
export async function queueClone(tx: Tx, project: Project) {
  const url = project.cloneUrl!;
  const [c] = project.codeHostConnectionId
    ? await tx
        .select()
        .from(s.connections)
        .where(eq(s.connections.id, project.codeHostConnectionId))
    : [];
  if (c && !connectionRepo(c, url))
    throw new Error(`Connection "${c.name}" is not for the server of this repository`);
  await tx.insert(s.commands).values({
    type: 'project.clone',
    runnerId: project.runnerId,
    payload: projectCloneCommandSchema.parse({
      projectId: project.id,
      url,
      branch: project.cloneBranch,
      path: project.path,
      connection: c
        ? {
            name: c.name,
            kind: c.kind,
            credentialRef: c.credentialRef,
            sealed: c.sealedSecret,
            keyId: c.keyId,
            appId: c.appId,
            baseUrl: c.baseUrl,
            credentialSource: c.credentialSource,
          }
        : null,
    }),
  });
}

/**
 * #7: the project and the command that clones its repository, all or nothing. As for a new project
 * (#158) it stays `creating`, and refuses runs, until the runner answers.
 */
export async function cloneProject(raw: unknown, createdBy: Starter = null) {
  const input = cloneProjectSchema.parse(raw);
  if (input.codeHostConnectionId) await assertCodeHostConnection(input.codeHostConnectionId);
  return db.transaction(async (tx) => {
    const runner = await projectRunner(tx, input.runnerId);
    const path = input.path ?? defaultClonePath(runner.roots, input.url.repo);
    if (!path)
      throw new Error(
        'The runner has not reported its PROJECT_ROOTS yet; start it, or name a folder',
      );
    const [project] = await tx
      .insert(s.projects)
      .values({
        name: input.name ?? input.url.repo.slice(0, 100),
        path,
        runnerId: runner.id,
        createdBy,
        folderStatus: 'creating',
        cloneUrl: input.url.url,
        cloneBranch: input.branch ?? null,
        // Nobody pulls in this folder, so its runs get the remote's code themselves.
        fetchBase: true,
        codeHostConnectionId: input.codeHostConnectionId ?? null,
      })
      .returning();
    await queueClone(tx, project);
    return project;
  });
}

export const cloneProjectRoutes = Router();
cloneProjectRoutes.post('/projects/clone', async (req, res) => {
  res.status(201).json(await cloneProject(req.body, req.user?.id));
});
