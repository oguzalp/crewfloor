import type { GithubMatch, TaskStatus, TrackerKind } from '@crewfloor/shared';

type Row = Record<string, any>;

export const trackers: Record<
  TrackerKind,
  { label: string; connections: readonly string[]; needs: string }
> = {
  github: {
    label: 'GitHub',
    connections: ['github_token', 'github_app'],
    needs: 'a GitHub token or GitHub App',
  },
  linear: { label: 'Linear', connections: ['linear_key'], needs: 'a Linear API key' },
  jira: { label: 'Jira', connections: ['jira_token'], needs: 'a Jira API token' },
  asana: { label: 'Asana', connections: ['asana_token'], needs: 'an Asana personal access token' },
  notion: { label: 'Notion', connections: ['notion_token'], needs: 'a Notion integration token' },
};

/** The statuses GitHub and Linear name a label or state for. */
export const namedStatuses = ['in_progress', 'review', 'blocked'] as const;
export const statusLabels: Record<TaskStatus, string> = {
  new: 'New',
  in_progress: 'In progress',
  review: 'Review',
  blocked: 'Blocked',
  done: 'Done',
};

export type Names = Partial<Record<(typeof namedStatuses)[number], string>>;
export type Draft = {
  kind: TrackerKind;
  name: string;
  connectionId: string;
  /** Minutes between syncs, as typed. */
  interval: string;
  importMode: 'filter' | 'pick';
  site: string;
  email: string;
  /** GitHub `owner/repo`, Linear team key, Jira project key, Asana project id, Notion database id. */
  container: string;
  projectId: string;
  /** GitHub: every open issue, or those with any or all of `labels`. */
  match: GithubMatch;
  labels: string[];
  /** Linear (#24): issues with any of these labels or in these states are left out. */
  excludeLabels: string[];
  excludeStates: string[];
  milestone: string;
  statuses: string[];
  section: string;
  tag: string;
  statusProperty: string;
  filterProperty: string;
  filterValue: string;
  /** Jira, Asana, Notion: tracker status name to Crewfloor status. */
  map: Record<string, TaskStatus>;
  /** GitHub, Linear: Crewfloor status to label or state name; null until pre-filled. */
  names: Names | null;
};

const emptyFilters = {
  projectId: '',
  match: 'any_label' as GithubMatch,
  labels: [] as string[],
  excludeLabels: [] as string[],
  excludeStates: [] as string[],
  milestone: '',
  statuses: [] as string[],
  section: '',
  tag: '',
  statusProperty: 'Status',
  filterProperty: '',
  filterValue: '',
  map: {} as Record<string, TaskStatus>,
};

/** GitHub and Linear mappings are pre-filled once the labels or states are listed. */
const prefills = (kind: TrackerKind) => kind === 'github' || kind === 'linear';

export function newDraft(kind: TrackerKind, name = ''): Draft {
  return {
    kind,
    name,
    connectionId: '',
    interval: '5',
    importMode: 'filter',
    site: '',
    email: '',
    container: '',
    ...emptyFilters,
    names: prefills(kind) ? null : {},
  };
}

/** Another repository, team, project or database: its filters and mapping do not carry over. */
export function withContainer(draft: Draft, container: string): Draft {
  if (container === draft.container) return draft;
  return { ...draft, ...emptyFilters, names: prefills(draft.kind) ? null : {}, container };
}

export function draftFromSource(source: Row): Draft {
  const c: Row = source.config ?? {};
  const github = source.kind === 'github';
  const container: Record<string, string> = {
    github: `${c.owner}/${c.repo}`,
    linear: c.teamKey,
    jira: c.projectKey,
    asana: c.projectGid,
    notion: c.databaseId,
  };
  return {
    ...newDraft(source.kind, source.name),
    connectionId: source.connectionId ?? '',
    interval: String(source.syncIntervalMinutes ?? 5),
    importMode: source.importMode ?? 'filter',
    site: c.site ?? '',
    email: c.email ?? '',
    container: container[source.kind] ?? '',
    projectId: c.projectId ?? '',
    // Sources saved before `match` existed need all of their labels.
    match: c.match ?? 'all_labels',
    labels: c.labels ?? [],
    excludeLabels: c.excludeLabels ?? [],
    excludeStates: c.excludeStates ?? [],
    milestone: c.milestone ? String(c.milestone) : '',
    statuses: c.statuses ?? [],
    section: c.section ?? '',
    tag: c.tag ?? '',
    statusProperty: c.statusProperty ?? 'Status',
    filterProperty: c.filterProperty ?? '',
    filterValue: c.filterValue ?? '',
    map: c.statusMap ?? {},
    names: (github ? c.statusLabels : c.statusStates) ?? {},
  };
}

export const named = (names: Names | null) =>
  Object.fromEntries(Object.entries(names ?? {}).filter(([, v]) => v));

/** The filter labels in use: picks made before switching to every issue are kept but not sent. */
export const filterLabels = (d: Draft) =>
  d.kind === 'github' && d.match === 'every_issue' ? [] : d.labels;

/** The config the API saves; preview sends exactly this, so it shows what a sync imports. */
export function toConfig(d: Draft): Row {
  if (d.kind === 'github') {
    const [owner, repo] = d.container.split('/');
    const milestone = d.milestone ? Number(d.milestone) : null;
    return {
      owner,
      repo,
      match: d.match,
      labels: filterLabels(d),
      milestone,
      statusLabels: named(d.names),
    };
  }
  if (d.kind === 'linear')
    return {
      teamKey: d.container,
      projectId: d.projectId,
      labels: d.labels,
      excludeLabels: d.excludeLabels,
      excludeStates: d.excludeStates,
      statusStates: named(d.names),
    };
  if (d.kind === 'jira')
    return {
      site: d.site.trim(),
      email: d.email.trim() || null,
      projectKey: d.container,
      labels: d.labels,
      statuses: d.statuses,
      statusMap: d.map,
    };
  if (d.kind === 'asana')
    return {
      projectGid: d.container,
      section: d.section || null,
      tag: d.tag || null,
      statusMap: d.map,
    };
  return {
    databaseId: d.container,
    statusProperty: d.statusProperty,
    filterProperty: d.filterProperty || null,
    filterValue: d.filterValue || null,
    statusMap: d.map,
  };
}

const categories: Record<string, TaskStatus> = { indeterminate: 'in_progress', done: 'done' };
/** What an unmapped status becomes: Jira follows the category, Asana and Notion say new. */
export const defaultStatus = (category?: string): TaskStatus => categories[category ?? ''] ?? 'new';
