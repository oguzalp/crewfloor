import { CODE_HOST_LABEL, GITLAB_COM, gitlabBase, type MergeCommand } from '@crewfloor/shared';
import { githubHost } from './github.js';
import { gitlabHost } from './gitlab.js';
import type { CodeHost } from './types.js';

type Target = Pick<MergeCommand, 'host' | 'owner' | 'repo' | 'baseUrl' | 'connection'>;

/**
 * #74: the adapter for the command's host. Throws a one-line reason, before any request, when the
 * host token is missing, the host has no adapter yet, or (#75) a GitLab token would go to another
 * server than its connection's.
 */
export function codeHostFor(
  target: Target,
  token: string | undefined,
  request: typeof fetch = fetch,
): CodeHost {
  const label = CODE_HOST_LABEL[target.host];
  if (target.host === 'bitbucket')
    throw new Error(`${label} pull requests are not supported yet (#76); merge it on ${label}`);
  if (!token) throw new Error(`${label} token is missing on this host`);
  if (target.host === 'github') return githubHost(target.owner, target.repo, token, request);
  const base = gitlabBase(target.baseUrl) ?? '';
  const allowed = gitlabBase(target.connection?.baseUrl ?? GITLAB_COM);
  if (!base || base !== allowed)
    throw new Error(
      `The merge request is on ${target.baseUrl ?? GITLAB_COM}, but connection ${target.connection?.name ?? '(none)'} is for ${allowed ?? 'another server'}`,
    );
  return gitlabHost(base, target.owner, target.repo, token, request);
}
