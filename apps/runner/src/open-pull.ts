import {
  CODE_HOST_CONNECTIONS,
  CODE_HOST_LABEL,
  GITLAB_COM,
  changeRequestUrl,
  gitlabBase,
  remoteRepo,
  type CodeHostKind,
  type CredentialCarrier,
  type OpenPullCommand,
} from '@crewfloor/shared';
import { codeHostFor } from './code-host/resolve.js';
import { codeHostToken, OPEN_PERMISSIONS } from './code-host/token.js';
import { explainGitError, gitRemote, tokenAccess } from './git-remote.js';
import { exec, uncommittedFiles } from './workspace.js';

const PUSH_TIMEOUT_MS = 5 * 60_000;
const NAMED = 10;

const git = (cwd: string, args: string[]) =>
  exec('git', ['-C', cwd, ...args]).then(
    ({ stdout }) => stdout.trim() || null,
    () => null, // Not a repository, or no such value.
  );

/** The machine's own sign-in for a host's public site, when the project names no connection. */
const hostCarrier = (host: CodeHostKind): CredentialCarrier => ({
  name: `Host ${host.toUpperCase()}_TOKEN`,
  credentialRef: `${host.toUpperCase()}_TOKEN`,
});

/** Where `origin` is and whose token goes there; a connection for another host is not used. */
function repository(url: string, connection: CredentialCarrier | null) {
  const own = connection?.kind === 'gitlab_token' ? gitlabBase(connection.baseUrl) : null;
  const repo = remoteRepo(url, own ? [own] : []);
  if (!repo)
    throw new Error(
      "This project's origin is not on GitHub, GitLab or Bitbucket Cloud. For a self-managed GitLab, pick its connection as the project's code host connection",
    );
  const baseUrl = ('baseUrl' in repo && repo.baseUrl) || null;
  if (own && repo.host === 'gitlab' && baseUrl !== own)
    throw new Error(
      `This project's origin is on ${baseUrl}, but connection ${connection!.name} is for ${own}`,
    );
  const fits = !!connection && CODE_HOST_CONNECTIONS[repo.host].includes(connection.kind ?? '');
  // `remoteRepo()` answers in lower case; the link keeps the spelling of the remote.
  const at = url.toLowerCase().lastIndexOf(repo.path);
  const path = url.slice(at, at + repo.path.length);
  return {
    host: repo.host,
    owner: path.slice(0, path.lastIndexOf('/')),
    repo: path.slice(path.lastIndexOf('/') + 1),
    baseUrl,
    connection: fits ? connection : hostCarrier(repo.host),
    fits,
  };
}

const leftOut = (files: string[]) =>
  files.length
    ? `Not committed, so not in the pull request: ${files.slice(0, NAMED).join(', ')}${files.length > NAMED ? ` and ${files.length - NAMED} more` : ''}.`
    : '';

/**
 * #279: pushes the worktree's branch to `origin` and opens its pull or merge request, or only
 * pushes when one is open already. Safe to repeat. Answers what the run says; throws a one-line
 * reason. Commits nothing and never forces.
 */
export async function openPullRequest(
  { worktree, connection, title, body }: Omit<OpenPullCommand, 'runId'>,
  { request = fetch, protocols }: { request?: typeof fetch; protocols?: string } = {},
) {
  // As configured, before any `insteadOf`: it can carry a token, so it is never shown.
  const url = await git(worktree, ['config', '--get', 'remote.origin.url']);
  if (!url) throw new Error('This project has no Git remote named origin');
  const branch = await git(worktree, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (!branch) throw new Error('The working folder is on no branch, so there is nothing to push');

  const target = repository(url, connection);
  const token = await codeHostToken(target, OPEN_PERMISSIONS, request);
  const host = codeHostFor(target, token, request);
  const label = CODE_HOST_LABEL[target.host];
  const base = await host.defaultBranch();
  if (branch === base)
    throw new Error(
      `The work is on ${base}, the default branch itself. A pull request needs a branch of its own: let the project's runs use a separate worktree`,
    );
  const files = await uncommittedFiles(worktree);
  const known = `refs/remotes/origin/${base}`;
  // Without a local copy of the default branch the host decides whether there is anything new.
  if ((await git(worktree, ['rev-list', '--count', 'HEAD', `^${known}`])) === '0')
    throw new Error(
      [`The branch ${branch} has no commit that is not in ${base} yet.`, leftOut(files)]
        .filter(Boolean)
        .join(' '),
    );

  // An ssh remote without a connection keeps the machine's own key.
  const access =
    target.fits || url.startsWith('https:')
      ? await tokenAccess(target.host, target.baseUrl ?? GITLAB_COM, url, token!)
      : { env: {}, close: async () => {} };
  try {
    await gitRemote(
      [
        ...['-C', worktree],
        // The folder's hooks are code the agent can write; they must not see this sign-in.
        ...['-c', 'core.hooksPath=/dev/null'],
        ...['push', '--quiet', 'origin', `HEAD:refs/heads/${branch}`],
      ],
      access.env,
      { timeoutMs: PUSH_TIMEOUT_MS, protocols },
    );
  } catch (e) {
    const why = explainGitError((e as Error).message, target.fits ? connection!.name : null);
    throw new Error(`Could not push ${branch} to ${label}. ${why}`, { cause: e });
  } finally {
    await access.close();
  }

  const open = await host.openFrom(branch);
  const number = open ?? (await host.open({ branch, base, title, body }));
  const link = changeRequestUrl(target.host, target.owner, target.repo, number, target.baseUrl);
  const what = target.host === 'gitlab' ? 'merge request' : 'pull request';
  return [
    open
      ? `Pushed ${branch} to the open ${what}: ${link}`
      : `Opened a ${what} from ${branch} into ${base}: ${link}`,
    leftOut(files),
  ]
    .filter(Boolean)
    .join('\n\n');
}
