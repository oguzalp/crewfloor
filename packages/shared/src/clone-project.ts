import { z } from 'zod';
import { CODE_HOST_CONNECTIONS, GITLAB_COM, gitlabBase, remoteRepo } from './code-host';
import { absolutePath } from './new-project';
import { credentialCarrierSchema, type CredentialCarrier } from './sealed';

const HOST = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;
const USER = /^[A-Za-z0-9_][\w.-]*$/;
const HINT = 'Use an https:// or ssh:// address, or git@host:owner/repo.git';
const PASSWORD =
  'Leave the password or token out of the address; pick a connection for the sign-in instead';

export type CloneUrl = { url: string; repo: string };

function httpsUrl(text: string): CloneUrl | string {
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return HINT;
  }
  if (parsed.password) return PASSWORD;
  if (parsed.search || parsed.hash) return 'Leave ? and # out of the repository address';
  // A user name is dropped: Bitbucket's copy button adds one, and it could be a pasted token.
  return withRepo(`https://${parsed.host}`, parsed.pathname, '/');
}

function sshUrl(text: string): CloneUrl | string {
  const m = /^ssh:\/\/(?:([^/@]*)@)?([^/@:]+)(?::(\d{1,5}))?\/(.+)$/i.exec(text);
  if (!m) return HINT;
  const [, user, host, port, path] = m;
  if (user?.includes(':')) return PASSWORD;
  if ((user !== undefined && !USER.test(user)) || !HOST.test(host!)) return HINT;
  return withRepo(`ssh://${user ? `${user}@` : ''}${host}${port ? `:${port}` : ''}`, path!, '/');
}

function withRepo(server: string, rawPath: string, separator: string): CloneUrl | string {
  const path = rawPath.replace(/^\/+|\/+$/g, '');
  const repo = path
    .split('/')
    .at(-1)!
    .replace(/\.git$/i, '');
  if (!repo || path.startsWith('-') || path.startsWith(':')) return HINT;
  return { url: `${server}${separator}${path}`, repo };
}

/**
 * #7: a repository address as Git gets it, and the repository's name; else why it is refused. Only
 * https and ssh: `file://` and `ext::` would read this host or run a command on it. No secret is
 * kept, because the address is stored and ends up in `.git/config`.
 */
export function parseCloneUrl(input: string): CloneUrl | string {
  const text = input.trim();
  // eslint-disable-next-line no-control-regex
  if (!text || text.length > 1000 || /[\s\x00-\x1f\x7f\\]/.test(text)) return HINT;
  if (/^https:\/\//i.test(text)) return httpsUrl(text);
  if (/^ssh:\/\//i.test(text)) return sshUrl(text);
  const scp = /^([^/@:]+)@([^/@:]+):(?!\/\/)(.+)$/.exec(text);
  if (scp && USER.test(scp[1]!) && HOST.test(scp[2]!) && !scp[3]!.startsWith('/'))
    return withRepo(`${scp[1]}@${scp[2]}`, scp[3]!, ':');
  return HINT;
}

/** The repository's folder name, as `git clone` would choose it. */
export const cloneFolder = (repo: string) =>
  repo
    .replace(/[^\w.-]+/g, '-')
    .replace(/^[.-]+/, '')
    .slice(0, 100) || 'project';

/** Where a clone goes when the user names no folder; null until the runner reported its roots. */
export const defaultClonePath = (roots: string[] | undefined, repo: string) =>
  roots?.[0] ? `${roots[0].replace(/\/+$/, '')}/${cloneFolder(repo)}` : null;

/**
 * Whether a code host connection is for the server of `url`: its token goes nowhere else. Answers
 * the host and `owner/repo`, or null.
 */
export function connectionRepo(
  connection: Pick<CredentialCarrier, 'kind' | 'baseUrl'>,
  url: string,
) {
  const gitlab = gitlabBase(connection.baseUrl) ?? GITLAB_COM;
  const repo = remoteRepo(url, [gitlab]);
  if (!repo || !CODE_HOST_CONNECTIONS[repo.host].includes(connection.kind ?? '')) return null;
  if ('baseUrl' in repo && repo.baseUrl !== gitlab) return null;
  return { host: repo.host, path: repo.path, gitlab };
}

const cloneUrlSchema = z.string().transform((text, ctx) => {
  const parsed = parseCloneUrl(text);
  if (typeof parsed !== 'string') return parsed;
  ctx.addIssue({ code: 'custom', message: parsed });
  return z.NEVER;
});
const branchSchema = z
  .string()
  .trim()
  .max(200)
  // eslint-disable-next-line no-control-regex
  .regex(/^(?!-)(?!.*\.\.)[^\s~^:?*[\\\x00-\x1f\x7f]+$/, 'Use a branch or tag name');

export const cloneProjectSchema = z
  .object({
    url: cloneUrlSchema,
    // Absent = the repository's name.
    name: z.string().trim().min(1).max(100).optional(),
    // Absent = the repository's default branch.
    branch: branchSchema.optional(),
    // Absent = a folder named after the repository in the runner's first PROJECT_ROOTS entry.
    path: absolutePath.optional(),
    // Absent = the runner host's own Git sign-in.
    codeHostConnectionId: z.guid().optional(),
    runnerId: z.guid().optional(),
  })
  .strict();

/** The `project.clone` command; the runner checks the address again before Git sees it. */
export const projectCloneCommandSchema = z.object({
  projectId: z.guid(),
  url: cloneUrlSchema.transform((x) => x.url),
  branch: branchSchema.nullable(),
  path: absolutePath,
  connection: credentialCarrierSchema.nullable(),
});
export type ProjectCloneCommand = z.infer<typeof projectCloneCommandSchema>;
