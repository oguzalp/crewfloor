import { spawn } from 'node:child_process';
import {
  connectionRepo,
  redact,
  type CodeHostKind,
  type CredentialCarrier,
} from '@crewfloor/shared';
import { codeHostToken } from './code-host/token.js';
import { providerEnvironment } from './config.js';
import { gitHost } from './run-code-host.js';
import { GITHUB, gitConfigEnv, tokenFolder } from './run-github.js';

type Access = { env: Record<string, string>; close: () => Promise<void> };

/**
 * #7: read access to `url` for one Git command, as a connection's account: a credential helper with
 * a 0600 token file, never an argument. Without a connection Git uses the host's own sign-in. A
 * token goes only to its connection's server.
 */
export async function gitAccess(
  connection: CredentialCarrier | null | undefined,
  url: string,
  request: typeof fetch = fetch,
): Promise<Access> {
  if (!connection) return { env: {}, close: async () => {} };
  const found = connectionRepo(connection, url);
  if (!found)
    throw new Error(`Connection "${connection.name}" is not for the server of this repository`);
  const [owner, repo] = [
    found.path.slice(0, found.path.lastIndexOf('/')),
    found.path.slice(found.path.lastIndexOf('/') + 1),
  ];
  const secret = await codeHostToken(
    { host: found.host, owner, repo, connection },
    { contents: 'read', metadata: 'read' },
    request,
  );
  return tokenAccess(found.host, found.gitlab, url, secret!);
}

/** One Git command's sign-in with `secret`, which only that code host's server gets. */
export async function tokenAccess(
  host: CodeHostKind,
  gitlab: string,
  url: string,
  secret: string,
): Promise<Access> {
  const git =
    host === 'github'
      ? GITHUB
      : host === 'gitlab'
        ? gitHost(gitlab, url, 'oauth2')
        : gitHost('https://bitbucket.org', url, 'x-token-auth');
  const folder = await tokenFolder(git.username);
  try {
    // A GitLab sign-in's token comes with `Bearer ` for the API; Git needs the bare token.
    await folder.write(secret.replace(/^Bearer /, ''));
  } catch (e) {
    await folder.remove();
    throw e;
  }
  return { env: gitConfigEnv(folder.helper, process.env, git), close: folder.remove };
}

const TAIL = 4000;
/** Nothing may ask on a terminal or in a window: a missing sign-in fails instead of hanging. */
const QUIET = {
  LC_ALL: 'C',
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '',
  SSH_ASKPASS_REQUIRE: 'never',
  GCM_INTERACTIVE: 'never',
};

/** Runs one Git command that talks to a remote; rejects with Git's last lines or the timeout. */
export function gitRemote(
  args: string[],
  env: Record<string, string>,
  { timeoutMs, protocols = 'https:ssh' }: { timeoutMs: number; protocols?: string },
) {
  return new Promise<void>((resolve, reject) => {
    // Its own session: ssh finds no terminal to ask on, and a timeout ends its helpers too.
    const child = spawn('git', args, {
      env: {
        ...providerEnvironment('claude'),
        ...env,
        ...QUIET,
        GIT_ALLOW_PROTOCOL: protocols,
      },
      stdio: ['ignore', 'ignore', 'pipe'],
      detached: true,
    });
    let output = '';
    child.stderr.on('data', (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-TAIL);
    });
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      try {
        process.kill(-child.pid!, 'SIGTERM');
      } catch {
        /* Already gone. */
      }
    }, timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`Git could not start: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (late)
        return reject(new Error(`Git timed out after ${Math.round(timeoutMs / 60_000)} min`));
      if (code === 0) return resolve();
      reject(new Error(output.trim() || `Git exited with code ${code}`));
    });
  });
}

/** What a failed clone or fetch means to the user; anything else is Git's own last lines. */
export function explainGitError(message: string, connection?: string | null) {
  const has = (pattern: RegExp) => pattern.test(message);
  if (has(/Host key verification failed/i))
    return 'The runner host does not know this SSH server yet. Connect to it once with ssh in a terminal there, or use the https address';
  if (has(/\[rejected\]/))
    return 'The branch has commits on the code host that this folder does not have, and Crewfloor never overwrites them. Bring them into the folder, then try again';
  const branch = /Remote branch (\S+) not found/i.exec(message);
  if (branch) return `The repository has no branch or tag ${branch[1]}`;
  if (has(/could not resolve host|connection refused|failed to connect|connection timed out/i))
    return 'The runner host could not reach the Git server. Check the address and the network';
  if (
    has(
      /could not read (username|password)|authentication failed|permission denied|access denied|returned error: 40[13]|not found|does not exist|not appear to be a git repository/i,
    )
  )
    return connection
      ? `The repository was not found, or connection "${connection}" may not read it. Check the address and the connection`
      : 'The repository was not found, or this host may not read it. Check the address, pick a connection, or sign in to Git on the runner host (an SSH key, or `gh auth login`)';
  // An address set up outside Crewfloor can carry a password.
  const lines = message.replace(/(:\/\/)[^/@\s]+@/g, '$1').split('\n');
  return redact(lines.slice(-3).join('\n'));
}
