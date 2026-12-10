/** Which tracker sources a pasted issue link or key can belong to, and what to ask each for (#222). */
export type LinkSource = { id: string; kind: string; config: Record<string, unknown> };
export type LinkTarget = { sourceId: string; ref: string };

const KEY = /^[A-Za-z][A-Za-z0-9_]{0,49}-\d{1,9}$/;
type Found = { kinds: string[]; ref: string; matches?: (source: LinkSource) => boolean };

const same = (value: unknown, other: string) => String(value).toLowerCase() === other.toLowerCase();
const keyFor = (field: 'teamKey' | 'projectKey', ref: string) => (s: LinkSource) =>
  same(s.config[field], ref.slice(0, ref.lastIndexOf('-')));

function fromGithub(url: URL): Found | null {
  const [, owner, repo, section, number] = url.pathname.split('/');
  if (section !== 'issues' || !/^\d+$/.test(number ?? '')) return null;
  return {
    kinds: ['github'],
    ref: number,
    matches: (s) => same(s.config.owner, owner) && same(s.config.repo, repo),
  };
}

function fromLinear(url: URL): Found | null {
  const ref = /\/issue\/([^/]+)/.exec(url.pathname)?.[1] ?? '';
  return KEY.test(ref)
    ? { kinds: ['linear'], ref: ref.toUpperCase(), matches: keyFor('teamKey', ref) }
    : null;
}

function fromJira(url: URL): Found | null {
  const ref =
    /\/(?:browse|issues)\/([^/]+)/.exec(url.pathname)?.[1] ??
    url.searchParams.get('selectedIssue') ??
    '';
  if (!KEY.test(ref)) return null;
  const project = keyFor('projectKey', ref);
  return {
    kinds: ['jira'],
    ref: ref.toUpperCase(),
    matches: (s) => same(s.config.site, url.hostname) && project(s),
  };
}

// An Asana task can sit in several projects and a Notion URL names no database, so every source of
// the kind is asked and the adapter says whether the item is in it.
function fromAsana(url: URL): Found | null {
  const ref = /\/task\/(\d+)/.exec(url.pathname)?.[1] ?? /^\/0\/\d+\/(\d+)/.exec(url.pathname)?.[1];
  return ref ? { kinds: ['asana'], ref } : null;
}

function fromNotion(url: URL): Found | null {
  const text = url.searchParams.get('p') ?? url.pathname;
  const ref = text
    .replace(/-/g, '')
    .match(/[0-9a-f]{32}(?![0-9a-f])/gi)
    ?.at(-1);
  return ref ? { kinds: ['notion'], ref } : null;
}

function parse(input: string): Found | null {
  if (KEY.test(input)) {
    const ref = input.toUpperCase();
    return {
      kinds: ['linear', 'jira'],
      ref,
      matches: (s) => keyFor(s.kind === 'linear' ? 'teamKey' : 'projectKey', ref)(s),
    };
  }
  if (!URL.canParse(input)) return null;
  const url = new URL(input);
  const host = url.hostname;
  if (url.protocol !== 'https:') return null;
  if (host === 'github.com') return fromGithub(url);
  if (host === 'linear.app') return fromLinear(url);
  if (host.endsWith('.atlassian.net')) return fromJira(url);
  if (host === 'app.asana.com') return fromAsana(url);
  if (/(^|\.)(notion\.so|notion\.site)$|^app\.notion\.com$/.test(host)) return fromNotion(url);
  return null;
}

/** Null when the input is no issue link or key; an empty list when no source here covers it. */
export function linkTargets(input: string, sources: LinkSource[]): LinkTarget[] | null {
  const found = parse(input.trim());
  if (!found) return null;
  return sources
    .filter((s) => found.kinds.includes(s.kind) && (found.matches?.(s) ?? true))
    .map((s) => ({ sourceId: s.id, ref: found.ref }));
}
