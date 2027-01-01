import { z } from 'zod';
import {
  githubSourceConfigSchema,
  type ExternalTask,
  type FetchedTask,
  type TaskSource,
  type TrackerComment,
  type TaskStatus,
} from '@crewfloor/shared';
import {
  applyLabelChange,
  newestComments,
  parseReply,
  safeJson,
  send,
  trackerComment,
} from './tracker-http.js';

export const API = 'https://api.github.com';
const PAGE = 100;
const MARKER_SCAN_PAGES = 10;
const SEARCH_PAGE = 50;
// The search API returns no more than the first 1000 hits.
const SEARCH_MAX = 1000;
const SINCE_OVERLAP_MS = 60_000;

// GitHub's wire format, only the fields read here; unknown keys pass.
const issueSchema = z
  .object({
    number: z.number().int().positive(),
    title: z.string(),
    body: z.string().nullable().optional(),
    state: z.enum(['open', 'closed']),
    html_url: z.string().url(),
    updated_at: z.string(),
    labels: z.array(z.object({ name: z.string() }).passthrough()),
    milestone: z
      .object({ number: z.number().int().positive() })
      .passthrough()
      .nullable()
      .optional(),
    pull_request: z.unknown().optional(),
    // GitHub's own issue status, in public preview since 2026-11: absent where it is not enabled,
    // and a changed shape must not stop the sync.
    status: z
      .object({ name: z.string(), category: z.string() })
      .passthrough()
      .nullable()
      .optional()
      .catch(undefined),
    comments: z.number().int().nonnegative().optional(),
  })
  .passthrough();
type Issue = z.infer<typeof issueSchema>;
const searchSchema = z
  .object({ total_count: z.number(), items: z.array(issueSchema) })
  .passthrough();
const commentsSchema = z.array(z.object({ body: z.string().nullable().optional() }).passthrough());
const threadSchema = z.array(
  z
    .object({
      id: z.number().int(),
      body: z.string().nullable().optional(),
      user: z.object({ login: z.string() }).passthrough().nullable().optional(),
      created_at: z.string(),
      updated_at: z.string(),
    })
    .passthrough(),
);
const OWN_MARKER = /\s*<!-- crewfloor:[^\n]*? -->/;
const cursorSchema = z.object({
  state: z.enum(['open', 'all']),
  since: z.string().datetime().nullable(),
  page: z.number().int().positive(),
  passStart: z.string().datetime().nullable(),
});
type Cursor = z.infer<typeof cursorSchema>;
const firstPass: Cursor = { state: 'open', since: null, page: 1, passStart: null };

/** A missing or unreadable cursor starts a new pass; the upsert makes re-reads harmless. */
function parseCursor(raw: string | null): Cursor {
  try {
    return raw ? cursorSchema.parse(JSON.parse(raw)) : firstPass;
  } catch {
    return firstPass;
  }
}

// A secondary limit sends `retry-after`; the primary one sends the reset epoch.
function rateLimitReset(response: Response) {
  const retryAfter = Number(response.headers.get('retry-after'));
  if (retryAfter > 0) return new Date(Date.now() + retryAfter * 1000);
  const reset = Number(response.headers.get('x-ratelimit-reset'));
  return new Date(reset > 0 ? reset * 1000 : Date.now() + 60_000);
}

/** One line naming the cause; never headers or the token. */
async function httpError(response: Response, method: string, path: string, repo: string) {
  const { status, headers } = response;
  if (status === 401) return new Error('GitHub rejected the token');
  if (status === 404)
    return new Error(
      `GitHub returned 404 for ${repo}: check the name and the token's Issues access`,
    );
  const limited =
    headers.get('retry-after') !== null || headers.get('x-ratelimit-remaining') === '0';
  if ((status === 403 || status === 429) && limited)
    return new Error(
      `GitHub rate limit reached; retry after ${rateLimitReset(response).toISOString()}`,
    );
  const text = await response.text().catch(() => '');
  const message = z.object({ message: z.string() }).safeParse(safeJson(text)).data?.message;
  return new Error(`GitHub ${status} for ${method} ${path}: ${(message ?? text).slice(0, 200)}`);
}

const NATIVE = { in_progress: 'In progress', review: 'In review' } as const;
/** What GitHub's own status means here; In review is a `started` status too, so it goes by name. */
function nativeStatus({ status }: Issue) {
  if (status?.category !== 'started') return null;
  return status.name === NATIVE.review ? 'review' : 'in_progress';
}

/** The status GitHub must be given for `target`, or undefined when it needs none. */
function nativeChange(
  issue: Issue,
  target: TaskStatus,
  labels: Partial<Record<TaskStatus, string>>,
) {
  if (!issue.status) return undefined;
  if (target === 'new')
    return ['backlog', 'planned'].includes(issue.status.category) ? undefined : 'Todo';
  if ((target !== 'in_progress' && target !== 'review') || labels[target]) return undefined;
  return nativeStatus(issue) === target ? undefined : NATIVE[target];
}

/** A status with a label goes by that label, any other by GitHub's own status. */
function statusOf(issue: Issue, labels: Partial<Record<TaskStatus, string>>): TaskStatus {
  if (issue.state === 'closed') return 'done';
  const names = new Set(issue.labels.map((x) => x.name));
  for (const status of ['blocked', 'review', 'in_progress'] as const)
    if (labels[status] && names.has(labels[status])) return status;
  const native = nativeStatus(issue);
  return native && !labels[native] ? native : 'new';
}

export function githubCall(token: string, repo: string, request: typeof fetch) {
  return async function call(method: string, path: string, body?: unknown, allow404 = false) {
    const response = await send(
      'GitHub',
      request,
      API + path,
      {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'crewfloor',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      `${method} ${path}`,
    );
    // 410 is a deleted issue.
    if (allow404 && (response.status === 404 || response.status === 410))
      return { response, json: null };
    if (!response.ok) throw await httpError(response, method, path, repo);
    if (response.status === 204) return { response, json: null };
    const json = safeJson(await response.text());
    if (json === undefined) throw new Error(`GitHub sent invalid JSON for ${method} ${path}`);
    return { response, json };
  };
}

/** GitHub Issues of one repository as a task source; `request` is the seam for recorded fixtures. */
export function githubTaskSource(
  rawConfig: unknown,
  token: string | undefined,
  request: typeof fetch = fetch,
): TaskSource {
  const config = githubSourceConfigSchema.parse(rawConfig);
  if (!token) throw new Error('GitHub token is missing on this host');
  const repo = `${config.owner}/${config.repo}`;
  const statusLabels: Partial<Record<TaskStatus, string>> = config.statusLabels;
  const issuePath = (externalId: string) => {
    if (!/^\d+$/.test(externalId)) throw new Error(`"${externalId}" is not a GitHub issue number`);
    return `/repos/${repo}/issues/${externalId}`;
  };

  const call = githubCall(token, repo, request);

  const toTask = (issue: Issue): ExternalTask => ({
    externalId: String(issue.number),
    key: `#${issue.number}`,
    url: issue.html_url,
    title: issue.title.trim().slice(0, 200) || `Issue #${issue.number}`,
    description: (issue.body ?? '').slice(0, 30000),
    status: statusOf(issue, statusLabels),
    labels: issue.labels.map((x) => x.name),
    milestone: issue.milestone?.number ?? null,
  });
  const readIssue = async (externalId: string) => {
    const { json } = await call('GET', issuePath(externalId), undefined, true);
    return json === null ? null : parseReply('GitHub', issueSchema, json, 'issue');
  };

  // GitHub's own label filter means "all of them", so "any of them" is checked here. Label names
  // ignore case there, so they do here too.
  const anyOf =
    config.match === 'any_label' && config.labels.length
      ? new Set(config.labels.map((x) => x.toLowerCase()))
      : null;
  const matches = (issue: Issue) =>
    !anyOf || issue.labels.some((x) => anyOf.has(x.name.toLowerCase()));

  const inRepo = (issue: Issue) =>
    issue.html_url.toLowerCase().startsWith(`https://github.com/${repo}/issues/`.toLowerCase());

  async function getMany(externalIds: string[]) {
    const found: FetchedTask[] = [];
    // shortcut: one request per pick; use GraphQL if picks ever strain the rate limit.
    for (const id of externalIds.filter((x) => /^\d+$/.test(x))) {
      const issue = await readIssue(id);
      // A transferred issue redirects to another repository; it is not this source's any more.
      if (issue && issue.pull_request === undefined && inRepo(issue))
        found.push({ task: toTask(issue), updatedAt: issue.updated_at });
    }
    return found;
  }

  async function search(query: string, cursor: string | null) {
    const page = Math.max(1, Number(cursor) || 1);
    // No qualifiers or operators from the user: they could widen the search past this repository.
    const text = query.replace(/[:"()\\]/g, ' ').toLowerCase();
    const params = new URLSearchParams({
      q: `repo:${repo} is:issue ${text}`.trim(),
      sort: 'updated',
      per_page: String(SEARCH_PAGE),
      page: String(page),
    });
    const { json } = await call('GET', `/search/issues?${params}`);
    const found = parseReply('GitHub', searchSchema, json, 'search');
    const done =
      found.items.length < SEARCH_PAGE ||
      page * SEARCH_PAGE >= Math.min(found.total_count, SEARCH_MAX);
    return {
      tasks: found.items.filter(inRepo).map(toTask),
      cursor: done ? null : String(page + 1),
      done,
    };
  }

  async function comment(externalId: string, body: string, key: string) {
    const marker = `<!-- crewfloor:${key} -->`;
    // shortcut: only the first 1000 comments are scanned; store GitHub's comment id if issues get longer.
    for (let page = 1; page <= MARKER_SCAN_PAGES; page++) {
      const { json } = await call(
        'GET',
        `${issuePath(externalId)}/comments?per_page=${PAGE}&page=${page}`,
      );
      const comments = parseReply('GitHub', commentsSchema, json, 'comment list');
      if (comments.some((x) => x.body?.includes(marker))) return;
      if (comments.length < PAGE) break;
    }
    await call('POST', `${issuePath(externalId)}/comments`, { body: `${body}\n\n${marker}` });
  }

  /** The issue's `comments` count picks the last two pages, which hold the newest 100. */
  async function listComments(externalId: string) {
    const issue = await readIssue(externalId);
    if (!issue) throw new Error(`GitHub issue ${repo}#${externalId} was not found`);
    const total = issue.comments ?? 0;
    const last = Math.ceil(total / PAGE);
    const found: TrackerComment[] = [];
    for (let page = Math.max(1, last - 1); page <= last; page++) {
      const { json } = await call(
        'GET',
        `${issuePath(externalId)}/comments?per_page=${PAGE}&page=${page}`,
      );
      for (const c of parseReply('GitHub', threadSchema, json, 'comment list')) {
        const body = c.body ?? '';
        found.push(
          trackerComment({
            id: String(c.id),
            author: c.user?.login ?? 'ghost',
            body: body.replace(OWN_MARKER, ''),
            createdAt: c.created_at,
            updatedAt: c.updated_at,
            origin: OWN_MARKER.test(body) ? 'crewfloor' : 'tracker',
          }),
        );
      }
    }
    return newestComments(found, total > found.length);
  }

  return {
    getMany,
    search,
    async list(rawCursor) {
      const cursor = parseCursor(rawCursor);
      const query = new URLSearchParams({
        state: cursor.state,
        sort: 'updated',
        direction: 'asc',
        per_page: String(PAGE),
        page: String(cursor.page),
      });
      if (config.labels.length && !anyOf) query.set('labels', config.labels.join(','));
      if (config.milestone !== null) query.set('milestone', String(config.milestone));
      if (cursor.since) query.set('since', cursor.since);
      const path = `/repos/${repo}/issues?${query.toString().replace(/\+/g, '%20')}`;
      const { response, json } = await call('GET', path);
      const items = parseReply('GitHub', z.array(issueSchema), json, 'issue list');
      const date = new Date(response.headers.get('date') ?? Date.now());
      const passStart =
        cursor.page === 1
          ? (Number.isNaN(date.getTime()) ? new Date() : date).toISOString()
          : cursor.passStart;
      const tasks = items.filter((x) => x.pull_request === undefined && matches(x)).map(toTask);
      // A full page may have more behind it; a short one ends the pass. The next pass re-reads
      // everything updated since this one started, so issues that moved mid-pass are not lost.
      if (items.length === PAGE)
        return {
          tasks,
          cursor: JSON.stringify({ ...cursor, page: cursor.page + 1, passStart }),
          done: false,
        };
      const since = new Date(Date.parse(passStart ?? new Date().toISOString()) - SINCE_OVERLAP_MS);
      const next: Cursor = { state: 'all', since: since.toISOString(), page: 1, passStart: null };
      return { tasks, cursor: JSON.stringify(next), done: true };
    },
    async get(externalId) {
      const issue = await readIssue(externalId);
      return issue && issue.pull_request === undefined ? toTask(issue) : null;
    },
    // Every step is skipped when already applied, so a retry is harmless. Filter labels are never touched.
    async updateStatus(externalId, status) {
      const issue = await readIssue(externalId);
      if (!issue) throw new Error(`GitHub issue ${repo}#${externalId} was not found`);
      const state = status === 'done' ? 'closed' : 'open';
      const native = nativeChange(issue, status, statusLabels);
      if (issue.state !== state || native)
        await call('PATCH', issuePath(externalId), {
          ...(issue.state !== state && { state }),
          ...(issue.state !== state && state === 'closed' && { state_reason: 'completed' }),
          ...(native && { status: native }),
        });
      const target = statusLabels[status];
      const current = new Set(issue.labels.map((x) => x.name));
      for (const label of Object.values(statusLabels))
        if (label && label !== target && current.has(label))
          await call(
            'DELETE',
            `${issuePath(externalId)}/labels/${encodeURIComponent(label)}`,
            undefined,
            true,
          );
      if (target && !current.has(target))
        await call('POST', `${issuePath(externalId)}/labels`, { labels: [target] });
    },
    // #94: one PATCH; GitHub creates a missing label. Filter labels are never removed.
    async updateFields(externalId, fields) {
      const issue = await readIssue(externalId);
      if (!issue) throw new Error(`GitHub issue ${repo}#${externalId} was not found`);
      const labels = applyLabelChange(
        issue.labels.map((x) => x.name),
        fields,
        config.labels,
      );
      await call('PATCH', issuePath(externalId), {
        ...(fields.title !== undefined && { title: fields.title }),
        ...(fields.description !== undefined && { body: fields.description }),
        ...(labels && { labels }),
      });
    },
    comment,
    link: (externalId, url, title, key) => comment(externalId, `[${title}](${url})`, key),
    listComments,
  };
}
