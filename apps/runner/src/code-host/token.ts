import type { MergeCommand } from '@crewfloor/shared';
import { githubToken, type AppPermissions } from '../github-app.js';
import { connectionSecret } from '../oauth.js';

export { LOGS_PERMISSIONS, MERGE_PERMISSIONS } from '../github-app.js';
/** The revert check reads pull requests and the issue timeline only. */
export const REVERT_PERMISSIONS: AppPermissions = {
  pull_requests: 'read',
  issues: 'read',
  metadata: 'read',
};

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
  if (target.host === 'github')
    return githubToken(target.connection, `${target.owner}/${target.repo}`, permissions, request);
  return connectionSecret(target.connection, request);
}
