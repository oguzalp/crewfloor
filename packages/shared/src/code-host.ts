import { z } from 'zod';

/**
 * #74: the code hosts a project's `origin` can live on. The runner merges, reads checks and looks
 * for reverts through one adapter per host: GitHub, GitLab (#75) and Bitbucket Cloud (#76).
 */
export const codeHostSchema = z.enum(['github', 'gitlab', 'bitbucket']);
export type CodeHostKind = z.infer<typeof codeHostSchema>;

export const CODE_HOST_LABEL: Record<CodeHostKind, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  bitbucket: 'Bitbucket',
};

/** The connection kinds that hold each host's token (#8: a GitHub App mints them). */
export const CODE_HOST_CONNECTIONS: Record<CodeHostKind, readonly string[]> = {
  github: ['github_token', 'github_app'],
  gitlab: ['gitlab_token'],
  bitbucket: ['bitbucket_token'],
};

export const GITLAB_COM = 'https://gitlab.com';

/**
 * #75: a GitLab connection's base URL as the runner uses it: https, no trailing slash, no query;
 * empty = gitlab.com. A relative-URL root (`https://acme.io/gitlab`) is kept. Null when it is not
 * a usable https URL.
 */
export function gitlabBase(url: string | null | undefined) {
  const text = url?.trim();
  if (!text) return GITLAB_COM;
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  if (parsed.search || parsed.hash) return null;
  return `https://${parsed.host.toLowerCase()}${parsed.pathname.replace(/\/+$/, '')}`;
}

const SEG = '[A-Za-z0-9_.-]+';

/**
 * One pull/merge request link of any host, as a POSIX-compatible pattern: Postgres `~*` and
 * JavaScript `RegExp` read it the same way. The `/-/merge_requests/` branch matches any host;
 * `parseChangeRequestUrl()` then keeps only gitlab.com and the GitLab hosts of connections.
 */
export const CHANGE_REQUEST_URL_PATTERN =
  `https://(github\\.com/${SEG}/${SEG}/pull` +
  `|[A-Za-z0-9.-]+(:[0-9]+)?(/${SEG})+/-/merge_requests` +
  `|bitbucket\\.org/${SEG}/${SEG}/pull-requests)/[0-9]+`;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export type ChangeRequestRef = {
  host: CodeHostKind;
  owner: string;
  repo: string;
  number: number;
  /** GitLab only: the instance the link points at (`gitlabBase()` form). */
  baseUrl?: string;
};

/** The GitLab bases a link or remote may use: gitlab.com plus the given ones, longest first. */
const bases = (gitlab: readonly string[]) =>
  [...new Set([GITLAB_COM, ...gitlab.map(gitlabBase).filter((b): b is string => !!b)])].sort(
    (a, b) => b.length - a.length,
  );

/**
 * Host, owner (GitLab: group path), repo and number of a pull/merge request link; else null.
 * `gitlab` lists the base URLs of the GitLab connections: a self-managed link counts only on one
 * of them (#75), so a link to an unknown server is never a merge target.
 */
export function parseChangeRequestUrl(
  url: string,
  gitlab: readonly string[] = [],
): ChangeRequestRef | null {
  const text = url.trim();
  const github = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)$/i.exec(text);
  if (github) return { host: 'github', owner: github[1]!, repo: github[2]!, number: +github[3]! };
  const bb = /^https:\/\/bitbucket\.org\/([\w.-]+)\/([\w.-]+)\/pull-requests\/(\d+)$/i.exec(text);
  if (bb) return { host: 'bitbucket', owner: bb[1]!, repo: bb[2]!, number: +bb[3]! };
  for (const base of bases(gitlab)) {
    // A GitLab project can sit in nested groups: everything before the last segment is the owner.
    const m = new RegExp(
      `^${escape(base)}/([\\w.-]+(?:/[\\w.-]+)*)/([\\w.-]+)/-/merge_requests/(\\d+)$`,
      'i',
    ).exec(text);
    if (m) return { host: 'gitlab', owner: m[1]!, repo: m[2]!, number: +m[3]!, baseUrl: base };
  }
  return null;
}

/** The web link of a pull/merge request (`baseUrl`: GitLab's instance, gitlab.com when absent). */
export function changeRequestUrl(
  host: CodeHostKind,
  owner: string,
  repo: string,
  n: number,
  baseUrl?: string | null,
) {
  if (host === 'gitlab') return `${baseUrl || GITLAB_COM}/${owner}/${repo}/-/merge_requests/${n}`;
  if (host === 'bitbucket') return `https://bitbucket.org/${owner}/${repo}/pull-requests/${n}`;
  return `https://github.com/${owner}/${repo}/pull/${n}`;
}

const PATH = '([\\w.-]+(?:/[\\w.-]+)*/[\\w.-]+?)(?:\\.git)?/?$';

/**
 * Host and `owner/repo` (lower case; GitLab owner may hold subgroups) of an https or ssh remote
 * URL, `.git` optional; null for any other host or shape. `gitlab` as in `parseChangeRequestUrl`;
 * an ssh remote matches a self-managed base by host name.
 */
export function remoteRepo(url: string, gitlab: readonly string[] = []) {
  const text = url.trim();
  const fixed: [CodeHostKind, string][] = [
    ['github', 'github\\.com'],
    ['bitbucket', 'bitbucket\\.org'],
  ];
  for (const [host, domain] of fixed) {
    const m = new RegExp(
      `^(?:https://(?:[^@/]+@)?${domain}/|git@${domain}:|ssh://git@${domain}/)${PATH}`,
      'i',
    ).exec(text);
    // GitHub and Bitbucket have exactly owner/repo.
    if (m) return m[1]!.split('/').length === 2 ? { host, path: m[1]!.toLowerCase() } : null;
  }
  for (const base of bases(gitlab)) {
    const { hostname, host, pathname } = new URL(base);
    const root = escape(pathname.replace(/\/$/, ''));
    const m = new RegExp(
      `^(?:https://(?:[^@/]+@)?${escape(host)}${root}/|git@${escape(hostname)}:|ssh://git@${escape(hostname)}(?::\\d+)?/)${PATH}`,
      'i',
    ).exec(text);
    if (m) return { host: 'gitlab' as const, path: m[1]!.toLowerCase(), baseUrl: base };
  }
  return null;
}
