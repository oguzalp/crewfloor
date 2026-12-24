import { GITLAB_COM, gitlabBase, remoteRepo, type CredentialCarrier } from '@crewfloor/shared';
import { followAccessToken } from './oauth.js';
import { gitConfigEnv, tokenFolder, type GitHost, type RunGithub } from './run-github.js';
import { originUrl } from './workspace.js';

/** Host variables a run on a connected account must not inherit: they would act as the host. */
const HOST_TOKENS = {
  gitlab: ['GITLAB_TOKEN', 'GITLAB_ACCESS_TOKEN', 'OAUTH_TOKEN'],
  bitbucket: ['BITBUCKET_TOKEN'],
};

/** Git's view of `base` for a remote; `ssh://` prefixes include the remote's own port. */
export function gitHost(base: string, remote: string, username: string): GitHost {
  const { origin, hostname } = new URL(base);
  const withPort = /^ssh:\/\/git@[^/]+\//i.exec(remote)?.[0];
  const ssh = new Set([`git@${hostname}:`, `ssh://git@${hostname}/`]);
  if (withPort) ssh.add(withPort);
  return { origin, root: `${base}/`, ssh: [...ssh], username };
}

/**
 * #77: a run whose project picked a GitLab or Bitbucket sign-in works as that account: Git asks a
 * helper that reads a 0600 file, which every token refresh rewrites, and the host's API token
 * variables hold the token of the start. Undefined when `origin` is not on the connection's server.
 */
export async function startRunCodeHost(
  carrier: CredentialCarrier,
  cwd: string,
  request: typeof fetch = fetch,
  checkMs?: number,
): Promise<RunGithub | undefined> {
  const host = carrier.kind === 'gitlab_token' ? 'gitlab' : 'bitbucket';
  const remote = await originUrl(cwd);
  const gitlab = gitlabBase(carrier.baseUrl) ?? GITLAB_COM;
  const repo = remote ? remoteRepo(remote, [gitlab]) : null;
  if (!remote || repo?.host !== host) return undefined;
  if (host === 'gitlab' && !('baseUrl' in repo && repo.baseUrl === gitlab)) return undefined;
  const git =
    host === 'gitlab'
      ? gitHost(gitlab, remote, 'oauth2')
      : gitHost('https://bitbucket.org', remote, 'x-token-auth');

  const folder = await tokenFolder(git.username);
  try {
    const { accessToken, stop } = await followAccessToken(carrier, folder.write, request, checkMs);
    const env: Record<string, string | null> = {
      ...Object.fromEntries(HOST_TOKENS[host].map((name) => [name, null])),
      ...gitConfigEnv(folder.helper, process.env, git),
      ...(host === 'gitlab'
        ? {
            GITLAB_TOKEN: accessToken,
            GITLAB_TOKEN_FILE: folder.tokenFile,
            // `glab` sends Bearer with this; an OAuth token is refused as a PRIVATE-TOKEN.
            GLAB_IS_OAUTH2: 'true',
            GITLAB_HOST: git.origin,
          }
        : { BITBUCKET_TOKEN: accessToken, BITBUCKET_TOKEN_FILE: folder.tokenFile }),
    };
    return {
      env,
      close: async () => {
        // The account's own sign-in goes on: nothing is revoked, only this run's copy goes.
        stop();
        await folder.remove();
      },
    };
  } catch (e) {
    await folder.remove();
    throw e;
  }
}
