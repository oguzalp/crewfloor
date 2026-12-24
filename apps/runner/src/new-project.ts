import fs from 'node:fs/promises';
import path from 'node:path';
import { starterFiles, type ProjectCreateCommand } from '@crewfloor/shared';
import { runnerConfig } from './config.js';
import { exec, validateProject } from './workspace.js';

/** Whether the folder is exactly what an earlier, interrupted command made: nothing more or less. */
async function isStarter(target: string, files: Record<string, string>) {
  if (!(await fs.lstat(target)).isDirectory()) return false;
  const names = await fs.readdir(target);
  if (names.sort().join('\n') !== Object.keys(files).sort().join('\n')) return false;
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(target, name);
    if (!(await fs.lstat(file)).isFile() || (await fs.readFile(file, 'utf8')) !== content)
      return false;
  }
  return true;
}

const insideGit = (dir: string) =>
  exec('git', ['-C', dir, 'rev-parse', '--is-inside-work-tree']).then(
    ({ stdout }) => stdout.trim() === 'true',
    () => false, // Git answers with an error outside a repository.
  );

/**
 * Where a project's folder goes, and whether something is there. The parent must exist inside
 * PROJECT_ROOTS after symlinks and outside any repository, whose worktrees the project's runs would
 * otherwise get.
 */
export async function projectTarget(folder: string, roots = runnerConfig.roots) {
  let parent: string;
  try {
    parent = await validateProject(path.dirname(folder), roots);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT')
      throw new Error(`The parent folder ${path.dirname(folder)} does not exist`, { cause: e });
    throw e;
  }
  const target = path.join(parent, path.basename(folder));
  if (await insideGit(parent))
    throw new Error(`${parent} is inside a Git repository; choose a folder outside it`);
  const exists = await fs.lstat(target).then(
    () => true,
    (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return false;
      throw e;
    },
  );
  return { parent, target, exists };
}
export const folderExists = (target: string) =>
  new Error(
    `${target} already exists. Add it as an existing folder, or choose another name or folder`,
  );

/**
 * #158: makes a new project's folder with its two starter files. A folder that exists is never
 * written to. The files are written aside and renamed, so a crash leaves no half-made project; a
 * repeated command finds the finished one and succeeds.
 */
export async function createProjectFolder(p: ProjectCreateCommand, roots = runnerConfig.roots) {
  const { parent, target, exists } = await projectTarget(p.path, roots);
  const files = starterFiles(p);
  if (exists) {
    if (await isStarter(target, files)) return;
    throw folderExists(target);
  }
  const staging = await fs.mkdtemp(path.join(parent, '.crewfloor-new-'));
  try {
    await fs.chmod(staging, 0o755); // mkdtemp makes it private.
    for (const [name, content] of Object.entries(files))
      await fs.writeFile(path.join(staging, name), content);
    await fs.rename(staging, target);
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}
