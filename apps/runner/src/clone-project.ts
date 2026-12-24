import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ProjectCloneCommand } from '@crewfloor/shared';
import { runnerConfig } from './config.js';
import { explainGitError, gitAccess, gitRemote } from './git-remote.js';
import { folderExists, projectTarget } from './new-project.js';
import { exec } from './workspace.js';

export const CLONE_TIMEOUT_MS = 30 * 60_000;

const gitValue = (cwd: string, args: string[]) =>
  exec('git', ['-C', cwd, ...args]).then(
    ({ stdout }) => stdout.trim(),
    () => null, // Not a repository, or no such value.
  );

/** Whether the folder is a clone of this address already: an earlier attempt whose answer got lost. */
async function isClone(target: string, p: ProjectCloneCommand) {
  if (!(await fs.lstat(target)).isDirectory()) return false;
  if ((await gitValue(target, ['config', '--get', 'remote.origin.url'])) !== p.url) return false;
  return !p.branch || (await gitValue(target, ['symbolic-ref', '--short', 'HEAD'])) === p.branch;
}

type Options = {
  roots?: string[];
  timeoutMs?: number;
  protocols?: string;
  request?: typeof fetch;
};

async function clone(p: ProjectCloneCommand, options: Options) {
  const { roots = runnerConfig.roots, timeoutMs = CLONE_TIMEOUT_MS, protocols, request } = options;
  const { parent, target, exists } = await projectTarget(p.path, roots);
  if (exists) {
    if (await isClone(target, p)) return;
    throw folderExists(target);
  }
  // What a clone that was cut off (a stopped runner) left behind.
  const prefix = `.crewfloor-clone-${p.projectId}-`;
  for (const name of await fs.readdir(parent))
    if (name.startsWith(prefix))
      await fs.rm(path.join(parent, name), { recursive: true, force: true });
  const staging = path.join(parent, prefix + randomUUID().slice(0, 8));
  const access = await gitAccess(p.connection, p.url, request);
  try {
    await gitRemote(
      [
        ...['clone', '--quiet', '--origin', 'origin'],
        ...(p.branch ? ['--branch', p.branch] : []),
        ...['--', p.url, staging],
      ],
      access.env,
      { timeoutMs, protocols },
    ).catch((e: Error) => {
      throw new Error(explainGitError(e.message, p.connection?.name), { cause: e });
    });
    await fs.rename(staging, target);
  } finally {
    await access.close();
    await fs.rm(staging, { recursive: true, force: true });
  }
}

const running = new Map<string, Promise<void>>();

/**
 * #7: clones a project's repository beside its folder and renames it into place, so a half clone
 * never looks like the project. A folder that exists is never written to. A repeated command joins
 * the clone that is running, or finds the finished one and succeeds.
 */
export function cloneProject(p: ProjectCloneCommand, options: Options = {}) {
  const current = running.get(p.projectId);
  if (current) return current;
  const started = clone(p, options).finally(() => running.delete(p.projectId));
  running.set(p.projectId, started);
  return started;
}
