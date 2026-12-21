import { CODE_HOST_LABEL, type MergeCommand } from '@crewfloor/shared';
import { githubHost } from './github.js';
import type { CodeHost } from './types.js';

type Target = Pick<MergeCommand, 'host' | 'owner' | 'repo'>;

/**
 * #74: the adapter for the command's host. Throws a one-line reason, before any request, when the
 * host token is missing or the host has no adapter yet.
 */
export function codeHostFor(
  target: Target,
  token: string | undefined,
  request: typeof fetch = fetch,
): CodeHost {
  const label = CODE_HOST_LABEL[target.host];
  if (target.host === 'gitlab')
    throw new Error(`${label} merge requests are not supported yet (#75); merge it on ${label}`);
  if (target.host === 'bitbucket')
    throw new Error(`${label} pull requests are not supported yet (#76); merge it on ${label}`);
  if (!token) throw new Error(`${label} token is missing on this host`);
  return githubHost(target.owner, target.repo, token, request);
}
