import type { RunInput } from '@crewfloor/shared';
import { explainGitError, gitAccess, gitRemote } from './git-remote.js';
import { exec, validateProject } from './workspace.js';

export const FETCH_TIMEOUT_MS = 2 * 60_000;

const value = (cwd: string, args: string[]) =>
  exec('git', ['-C', cwd, ...args]).then(
    ({ stdout }) => stdout.trim() || null,
    () => null, // Not a repository, or no such value.
  );

const fetching = new Map<string, Promise<void>>();
/** One fetch at a time per repository: two at once fail on each other's ref locks. */
function inTurn(project: string, work: () => Promise<void>) {
  const turn = (fetching.get(project) ?? Promise.resolve()).then(work);
  const settled = turn.catch(() => undefined);
  fetching.set(project, settled);
  void settled.then(() => {
    if (fetching.get(project) === settled) fetching.delete(project);
  });
  return turn;
}

type Options = { protocols?: string; request?: typeof fetch };

async function fetchOrigin(
  project: string,
  { connection }: NonNullable<RunInput['fetchBase']>,
  { protocols, request }: Options,
) {
  // As configured, before any `insteadOf`: it can carry a token, so it is never shown.
  const url = (await value(project, ['config', '--get', 'remote.origin.url'])) ?? '';
  const access = await gitAccess(connection, url, request);
  try {
    await gitRemote(
      ['-C', project, 'fetch', '--quiet', '--no-recurse-submodules', 'origin'],
      access.env,
      { timeoutMs: FETCH_TIMEOUT_MS, protocols },
    );
  } finally {
    await access.close();
  }
}

/**
 * #7: the commit a new worktree starts from when the project fetches before each run: what the
 * folder's branch is on `origin` now. The folder's own files and branch stay as they are, so
 * commits only it has win over the remote. Nothing here fails the run; `notes` say what was not
 * possible.
 */
export async function freshBase(
  input: Pick<RunInput, 'path' | 'baseRef' | 'worktree' | 'runInPlace' | 'fetchBase'>,
  options: Options = {},
): Promise<{ baseRef?: string; notes: string[] }> {
  const chosen = input.baseRef && input.baseRef !== 'HEAD';
  if (!input.fetchBase || input.worktree || input.runInPlace || chosen) return { notes: [] };
  const project = await validateProject(input.path);
  if (!(await value(project, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])))
    return { notes: [] }; // No Git or no commit yet: the run works in the folder.
  const upstream = await value(project, ['rev-parse', '--symbolic-full-name', '@{upstream}']);
  if (!upstream?.startsWith('refs/remotes/origin/'))
    return {
      notes: [
        "Not fetched: the project folder's branch follows no branch of origin, so this run starts from the folder's last commit",
      ],
    };
  const name = upstream.replace('refs/remotes/', '');
  const notes: string[] = [];
  await inTurn(project, () => fetchOrigin(project, input.fetchBase!, options)).catch((e: Error) => {
    const why = explainGitError(e.message, input.fetchBase!.connection?.name);
    notes.push(`Could not fetch origin, so this run may start from older code. ${why}`);
  });
  const remote = await value(project, ['rev-parse', '--verify', '--quiet', `${upstream}^{commit}`]);
  const contained =
    remote &&
    (await exec('git', ['-C', project, 'merge-base', '--is-ancestor', 'HEAD', remote]).then(
      () => true,
      () => false, // Exit 1: the folder has commits of its own.
    ));
  if (contained) return { baseRef: remote, notes };
  notes.push(
    remote
      ? `The project folder has commits that are not on ${name}, so this run starts from the folder's last commit`
      : `${name} is gone on the remote, so this run starts from the folder's last commit`,
  );
  return { notes };
}
