import { z } from 'zod';

/**
 * #74: the code hosts a project's `origin` can live on. The runner merges, reads checks and looks
 * for reverts through one adapter per host; only GitHub has one until #75 (GitLab) and #76
 * (Bitbucket).
 */
export const codeHostSchema = z.enum(['github', 'gitlab', 'bitbucket']);
export type CodeHostKind = z.infer<typeof codeHostSchema>;

export const CODE_HOST_LABEL: Record<CodeHostKind, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  bitbucket: 'Bitbucket',
};

const SEG = '[A-Za-z0-9_.-]+';

/**
 * One pull/merge request link of any host, as a POSIX-compatible pattern: Postgres `~*` and
 * JavaScript `RegExp` read it the same way.
 */
export const CHANGE_REQUEST_URL_PATTERN =
  `https://(github\\.com/${SEG}/${SEG}/pull` +
  `|gitlab\\.com/${SEG}(/${SEG})+/-/merge_requests` +
  `|bitbucket\\.org/${SEG}/${SEG}/pull-requests)/[0-9]+`;

const LINKS: [CodeHostKind, RegExp][] = [
  ['github', /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)$/i],
  // A GitLab project can sit in nested groups: everything before the last segment is the owner.
  [
    'gitlab',
    /^https:\/\/gitlab\.com\/([\w.-]+(?:\/[\w.-]+)*)\/([\w.-]+)\/-\/merge_requests\/(\d+)$/i,
  ],
  ['bitbucket', /^https:\/\/bitbucket\.org\/([\w.-]+)\/([\w.-]+)\/pull-requests\/(\d+)$/i],
];

/** Host, owner (GitLab: group path), repo and number of a pull/merge request link; else null. */
export function parseChangeRequestUrl(url: string) {
  const text = url.trim();
  for (const [host, re] of LINKS) {
    const m = re.exec(text);
    if (m) return { host, owner: m[1]!, repo: m[2]!, number: Number(m[3]) };
  }
  return null;
}

const DOMAINS: Record<CodeHostKind, string> = {
  github: 'github.com',
  gitlab: 'gitlab.com',
  bitbucket: 'bitbucket.org',
};

/** The web link of a pull/merge request. */
export function changeRequestUrl(host: CodeHostKind, owner: string, repo: string, n: number) {
  const base = `https://${DOMAINS[host]}/${owner}/${repo}`;
  if (host === 'gitlab') return `${base}/-/merge_requests/${n}`;
  if (host === 'bitbucket') return `${base}/pull-requests/${n}`;
  return `${base}/pull/${n}`;
}

/**
 * Host and `owner/repo` (lower case; GitLab owner may hold subgroups) of an https or ssh remote
 * URL, `.git` optional; null for any other host or shape.
 */
export function remoteRepo(url: string) {
  const text = url.trim();
  for (const host of codeHostSchema.options) {
    const domain = DOMAINS[host].replace('.', '\\.');
    const m = new RegExp(
      `^(?:https://(?:[^@/]+@)?${domain}/|git@${domain}:|ssh://git@${domain}/)([\\w.-]+(?:/[\\w.-]+)*/[\\w.-]+?)(?:\\.git)?/?$`,
      'i',
    ).exec(text);
    if (!m) continue;
    const parts = m[1]!.split('/');
    // GitHub and Bitbucket have exactly owner/repo; only GitLab nests groups.
    if (host !== 'gitlab' && parts.length !== 2) return null;
    return { host, path: m[1]!.toLowerCase() };
  }
  return null;
}
