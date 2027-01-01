import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { CodeHostKind, MergeCommand } from '@crewfloor/shared';
import { githubToken, type AppPermissions } from '../github-app.js';
import { connectionSecret } from '../oauth.js';

export { LOGS_PERMISSIONS, MERGE_PERMISSIONS } from '../github-app.js';
/** The revert check reads pull requests and the issue timeline only. */
export const REVERT_PERMISSIONS: AppPermissions = {
  pull_requests: 'read',
  issues: 'read',
  metadata: 'read',
};

/** #276: a comment needs no more than the pull request itself. */
export const COMMENT_PERMISSIONS: AppPermissions = { pull_requests: 'write', metadata: 'read' };

/** #279: pushing a branch and opening its pull request. */
export const OPEN_PERMISSIONS: AppPermissions = {
  contents: 'write',
  pull_requests: 'write',
  metadata: 'read',
};

const exec = promisify(execFile);

/**
 * The token of the host's own `gh` sign-in, with which agents already open pull requests. The
 * default when a project names no connection and the host sets no GITHUB_TOKEN.
 */
async function ghToken() {
  const { stdout } = await exec('gh', ['auth', 'token', '--hostname', 'github.com'], {
    timeout: 10000,
  }).catch(() => ({ stdout: '' }));
  const token = stdout.trim();
  // Never the command's own output: it could hold part of a token.
  if (!token)
    throw new Error(
      'No GitHub sign-in on this host. Run "gh auth login" there, or pick a code host connection in Settings → Projects',
    );
  return token;
}

/** #276: whether this machine has a token of its own for a host's public site; never which. */
export async function hasHostToken(host: CodeHostKind) {
  if (host === 'gitlab') return !!process.env.GITLAB_TOKEN;
  if (host === 'bitbucket') return !!process.env.BITBUCKET_TOKEN;
  return (
    !!process.env.GITHUB_TOKEN ||
    ghToken().then(
      () => true,
      () => false,
    )
  );
}

/**
 * #8: the token for one merge or revert check: an installation token for that repository when
 * the connection is a GitHub App, the connection's own token otherwise (#77: refreshed first when
 * it comes from an OAuth sign-in).
 */
export async function codeHostToken(
  target: Pick<MergeCommand, 'host' | 'owner' | 'repo' | 'connection'>,
  permissions: AppPermissions,
  request: typeof fetch = fetch,
) {
  if (!target.connection) return undefined;
  const { kind, credentialRef, sealed } = target.connection;
  // No kind: the host's own variable, not a connection that somebody added (`hostVariable()`).
  const hostDefault = !kind && !sealed && credentialRef === 'GITHUB_TOKEN';
  if (target.host === 'github' && hostDefault && !process.env.GITHUB_TOKEN) return ghToken();
  if (target.host === 'github')
    return githubToken(target.connection, `${target.owner}/${target.repo}`, permissions, request);
  return connectionSecret(target.connection, request);
}
