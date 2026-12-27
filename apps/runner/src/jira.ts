import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import {
  COMMENT_LIMIT,
  jiraSourceConfigSchema,
  type ExternalTask,
  type TaskSource,
  type TaskStatus,
} from '@crewfloor/shared';
import { adfToText, markdownToAdf, type AdfNode } from './adf.js';
import { isJiraOauth, jiraAccess } from './jira-access.js';
import { newestComments, parseReply, safeJson, send, trackerComment } from './tracker-http.js';

const PAGE = 100;
const SEARCH_PAGE = 50;
const COMMENT_SCAN_PAGES = 10;
const SINCE_OVERLAP_MS = 60_000;
const MAX_ATTEMPTS = 3;
// A longer Retry-After (the hourly quota) fails the sync with the reset time instead of blocking it.
const MAX_RETRY_WAIT_S = 30;
const FIELDS = 'summary,description,status,issuelinks';
// Comment property that carries the idempotency key.
const MARKER = 'crewfloor';
// Status category keys (`undefined` is the fourth, treated as new).
const CATEGORY_STATUS: Record<string, TaskStatus> = {
  indeterminate: 'in_progress',
  done: 'done',
};
const TARGET_CATEGORY: Record<TaskStatus, string> = {
  new: 'new',
  in_progress: 'indeterminate',
  review: 'indeterminate',
  blocked: 'indeterminate',
  done: 'done',
};
const CATEGORY_NAME: Record<string, string> = {
  new: 'To Do',
  indeterminate: 'In Progress',
  done: 'Done',
};

// Jira's wire format, only the fields read here; unknown keys pass.
const adfSchema: z.ZodType<AdfNode> = z.lazy(() =>
  z.object({
    type: z.string(),
    text: z.string().optional(),
    attrs: z.record(z.string(), z.unknown()).optional(),
    marks: z
      .array(z.object({ type: z.string(), attrs: z.record(z.string(), z.unknown()).optional() }))
      .optional(),
    content: z.array(adfSchema).optional(),
  }),
);
const statusSchema = z
  .object({ name: z.string(), statusCategory: z.object({ key: z.string() }).passthrough() })
  .passthrough();
type Status = z.infer<typeof statusSchema>;
const issueSchema = z
  .object({
    id: z.string().regex(/^\d+$/),
    key: z.string(),
    fields: z
      .object({
        summary: z.string().nullable().optional(),
        description: adfSchema.nullable().optional(),
        status: statusSchema,
        issuelinks: z
          .array(
            z
              .object({
                type: z.object({ name: z.string() }).passthrough(),
                inwardIssue: z.object({ id: z.string() }).passthrough().optional(),
              })
              .passthrough(),
          )
          .optional(),
      })
      .passthrough(),
  })
  .passthrough();
type Issue = z.infer<typeof issueSchema>;
const bulkSchema = z.object({
  issues: z.array(
    issueSchema.extend({
      fields: issueSchema.shape.fields.extend({
        updated: z.string(),
        project: z.object({ key: z.string() }).passthrough(),
      }),
    }),
  ),
});
const searchSchema = z
  .object({
    issues: z.array(issueSchema),
    nextPageToken: z.string().nullable().optional(),
    isLast: z.boolean().optional(),
  })
  .passthrough();
const transitionsSchema = z.object({
  transitions: z.array(z.object({ id: z.string(), to: statusSchema }).passthrough()),
});
const commentPageSchema = z
  .object({
    comments: z.array(z.object({ id: z.string().regex(/^\d+$/) }).passthrough()),
    startAt: z.number(),
    total: z.number(),
  })
  .passthrough();
const commentPropertiesSchema = z
  .object({
    values: z.array(
      z
        .object({
          id: z.string().optional(),
          properties: z.array(z.object({ key: z.string(), value: z.unknown() })).optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();
const threadSchema = z
  .object({
    comments: z.array(
      z
        .object({
          id: z.string().regex(/^\d+$/),
          author: z.object({ displayName: z.string() }).passthrough().optional(),
          body: adfSchema.optional(),
          created: z.string(),
          updated: z.string(),
        })
        .passthrough(),
    ),
    total: z.number(),
  })
  .passthrough();
const markerSchema = z.object({ key: z.string() }).passthrough();
const errorSchema = z
  .object({
    errorMessages: z.array(z.string()).optional(),
    errors: z.record(z.string(), z.string()).optional(),
  })
  .passthrough();

const cursorSchema = z.object({
  since: z.string().datetime().nullable(),
  // The relative JQL window of the current pass, fixed so every page sends the same query.
  minutes: z.number().int().positive().nullable(),
  after: z.string().nullable(),
  passStart: z.string().datetime().nullable(),
});
type Cursor = z.infer<typeof cursorSchema>;
const firstPass: Cursor = { since: null, minutes: null, after: null, passStart: null };

/** A missing or unreadable cursor starts a new pass; the upsert makes re-reads harmless. */
function parseCursor(raw: string | null): Cursor {
  try {
    return raw ? cursorSchema.parse(JSON.parse(raw)) : firstPass;
  } catch {
    return firstPass;
  }
}

// Jira sends `Retry-After` in seconds and, with a 429, `X-RateLimit-Reset` as an ISO time.
function rateLimitReset(headers: Headers) {
  const reset = Date.parse(headers.get('x-ratelimit-reset') ?? '');
  if (reset > 0) return new Date(reset);
  const retryAfter = Number(headers.get('retry-after'));
  return new Date(Date.now() + (retryAfter > 0 ? retryAfter : 60) * 1000);
}

const quote = (value: string) => `"${value.replace(/["\\]/g, '\\$&')}"`;

/** Jira Cloud issues of one project as a task source; `request` and `wait` are seams for tests. */
export function jiraTaskSource(
  rawConfig: unknown,
  apiToken: string | undefined,
  request: typeof fetch = fetch,
  wait: (ms: number) => Promise<unknown> = sleep,
): TaskSource {
  const config = jiraSourceConfigSchema.parse(rawConfig);
  if (!apiToken) throw new Error('Jira API token is missing on this host');
  const map: Record<string, TaskStatus> = config.statusMap;

  /** One line naming the cause; never headers or the token. */
  async function httpError(response: Response, label: string) {
    const { status } = response;
    if (status === 401)
      return new Error(
        isJiraOauth(apiToken!)
          ? 'Jira rejected the sign-in: reconnect it in Settings'
          : 'Jira rejected the email or API token',
      );
    if (status === 403)
      return new Error(`Jira refused ${label}: check the account's access to ${config.projectKey}`);
    if (status === 404)
      return new Error(
        `Jira returned 404 for ${label}: check the site, the project key and the account's access`,
      );
    const text = await response.text().catch(() => '');
    const body = errorSchema.safeParse(safeJson(text)).data;
    const message = body?.errorMessages?.[0] ?? Object.values(body?.errors ?? {})[0] ?? text;
    return new Error(`Jira ${status} for ${label}: ${message.replace(/\s+/g, ' ').slice(0, 200)}`);
  }

  /** One REST call; a short 429 waits `Retry-After` and retries, up to three attempts. */
  async function call(label: string, method: string, path: string, body?: unknown, ok404 = false) {
    const { base, authorization } = await jiraAccess(config, apiToken!, request);
    for (let attempt = 1; ; attempt++) {
      const response = await send(
        'Jira',
        request,
        `${base}${path}`,
        {
          method,
          headers: {
            Authorization: authorization,
            Accept: 'application/json',
            'User-Agent': 'crewfloor',
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        },
        label,
      );
      if (response.status === 429) {
        const retryAfter = Number(response.headers.get('retry-after'));
        if (retryAfter > 0 && retryAfter <= MAX_RETRY_WAIT_S && attempt < MAX_ATTEMPTS) {
          await wait(retryAfter * 1000);
          continue;
        }
        throw new Error(
          `Jira rate limit reached; retry after ${rateLimitReset(response.headers).toISOString()}`,
        );
      }
      if (response.ok || (ok404 && response.status === 404)) return response;
      throw await httpError(response, label);
    }
  }

  async function read<S extends z.ZodTypeAny>(response: Response, schema: S, label: string) {
    const json = safeJson(await response.text());
    if (json === undefined) throw new Error(`Jira sent invalid JSON for ${label}`);
    return parseReply('Jira', schema, json, `${label} reply`);
  }

  const statusOf = (status: Status): TaskStatus =>
    map[status.name] ?? CATEGORY_STATUS[status.statusCategory.key] ?? 'new';
  // #219: in progress by its category only, while the mapping names other statuses for it.
  const isInferred = (status: Status) =>
    !map[status.name] &&
    statusOf(status) === 'in_progress' &&
    Object.values(map).includes('in_progress');

  const toTask = (issue: Issue): ExternalTask => ({
    externalId: issue.id,
    key: issue.key,
    url: `https://${config.site}/browse/${issue.key}`,
    title: (issue.fields.summary ?? '').trim().slice(0, 200) || issue.key,
    description: issue.fields.description
      ? adfToText(issue.fields.description).slice(0, 30000)
      : '',
    status: statusOf(issue.fields.status),
    ...(isInferred(issue.fields.status) && { statusInferred: true }),
    // In a "Blocks" link, `inwardIssue` is the one that blocks this issue.
    blockedBy: (issue.fields.issuelinks ?? [])
      .flatMap((x) => (x.type.name === 'Blocks' && x.inwardIssue ? [x.inwardIssue.id] : []))
      .slice(0, 50),
  });

  const listed = new Set(config.statuses.map((x) => x.toLowerCase()));
  const inFilter = (issue: Issue) =>
    !listed.size ||
    listed.has(issue.fields.status.name.toLowerCase()) ||
    issue.fields.status.statusCategory.key === 'done';

  function jql(minutes: number | null) {
    const clauses = [
      `project = ${quote(config.projectKey)}`,
      ...config.labels.map((x) => `labels = ${quote(x)}`),
      // Done stays visible, so an issue that leaves the listed statuses by closing still syncs.
      // Later passes read every status: an issue moved out of them (To Do → In Progress) still
      // updates its task, marked `updateOnly` so it is never imported.
      ...(config.statuses.length && minutes === null
        ? [`(status in (${config.statuses.map(quote).join(', ')}) OR statusCategory = Done)`]
        : []),
      // The first pass imports open issues; later passes re-read every status since.
      minutes === null ? 'statusCategory != Done' : `updated >= "-${minutes}m"`,
    ];
    return `${clauses.join(' AND ')} ORDER BY created ASC`;
  }

  async function getMany(externalIds: string[]) {
    // Bulk fetch also takes keys, which is what a pasted link names.
    const ids = externalIds.filter((x) => /^(\d+|[A-Z][A-Z0-9_]*-\d+)$/.test(x));
    if (!ids.length) return [];
    // Bulk fetch leaves a deleted or hidden issue out; `id in (...)` in JQL would fail instead.
    const label = 'bulk fetch';
    const { issues } = await read(
      await call(label, 'POST', '/rest/api/3/issue/bulkfetch', {
        issueIdsOrKeys: ids,
        fields: [...FIELDS.split(','), 'updated', 'project'],
      }),
      bulkSchema,
      label,
    );
    return issues
      .filter((x) => x.fields.project.key === config.projectKey)
      .map((x) => ({ task: toTask(x), updatedAt: new Date(x.fields.updated).toISOString() }));
  }

  async function search(query: string, cursor: string | null) {
    // Punctuation is query syntax inside `text ~`, so only words are kept.
    const text = query.replace(/[^\p{L}\p{N}_\s-]/gu, ' ').trim();
    const clauses = [`project = ${quote(config.projectKey)}`];
    if (text) clauses.push(`text ~ ${quote(text)}`);
    const params = new URLSearchParams({
      jql: `${clauses.join(' AND ')} ORDER BY updated DESC`,
      fields: FIELDS,
      maxResults: String(SEARCH_PAGE),
    });
    if (cursor) params.set('nextPageToken', cursor);
    const response = await call('search', 'GET', `/rest/api/3/search/jql?${params}`);
    const data = await read(response, searchSchema, 'search');
    const next = data.isLast === true ? null : (data.nextPageToken ?? null);
    return { tasks: data.issues.map(toTask), cursor: next, done: !next };
  }

  /** Whether a comment with this key's property exists (newest 1000 comments). */
  async function hasComment(externalId: string, key: string) {
    for (let page = 0; page < COMMENT_SCAN_PAGES; page++) {
      const params = new URLSearchParams({
        orderBy: '-created',
        startAt: String(page * PAGE),
        maxResults: String(PAGE),
      });
      const label = 'comments';
      const listed = await read(
        await call(
          label,
          'GET',
          `/rest/api/3/issue/${encodeURIComponent(externalId)}/comment?${params}`,
        ),
        commentPageSchema,
        label,
      );
      if (!listed.comments.length) return false;
      // The issue comment list has no `expand=properties`; the by-id list does.
      const detail = await commentProperties(listed.comments.map((x) => x.id));
      const found = detail.values.some((c) =>
        c.properties?.some(
          (p) => p.key === MARKER && markerSchema.safeParse(p.value).data?.key === key,
        ),
      );
      if (found) return true;
      if (listed.startAt + listed.comments.length >= listed.total) return false;
    }
    return false;
  }

  /** Comment properties of these comments (the by-id list is the only one that expands them). */
  async function commentProperties(ids: string[]) {
    const label = 'comment properties';
    return read(
      await call(
        label,
        'POST',
        `/rest/api/3/comment/list?expand=properties&maxResults=${COMMENT_LIMIT}`,
        {
          ids: ids.map(Number),
        },
      ),
      commentPropertiesSchema,
      label,
    );
  }

  /** The newest 100, newest first from Jira; a short page (Jira may cap `maxResults`) reads on. */
  async function listComments(externalId: string) {
    const found: z.infer<typeof threadSchema>['comments'] = [];
    let total = 0;
    while (found.length < COMMENT_LIMIT) {
      const params = new URLSearchParams({
        orderBy: '-created',
        startAt: String(found.length),
        maxResults: String(COMMENT_LIMIT - found.length),
      });
      const label = 'comments';
      const page = await read(
        await call(
          label,
          'GET',
          `/rest/api/3/issue/${encodeURIComponent(externalId)}/comment?${params}`,
        ),
        threadSchema,
        label,
      );
      total = page.total;
      found.push(...page.comments.slice(0, COMMENT_LIMIT - found.length));
      if (!page.comments.length || found.length >= total) break;
    }
    const own = new Set<string>();
    if (found.length)
      for (const c of (await commentProperties(found.map((x) => x.id))).values)
        if (c.id && c.properties?.some((p) => p.key === MARKER)) own.add(c.id);
    const comments = found.map((c) =>
      trackerComment({
        id: c.id,
        author: c.author?.displayName ?? 'Jira',
        body: c.body ? adfToText(c.body) : '',
        createdAt: c.created,
        updatedAt: c.updated,
        origin: own.has(c.id) ? 'crewfloor' : 'tracker',
      }),
    );
    return newestComments(comments, total > found.length);
  }

  async function comment(externalId: string, body: string, key: string) {
    if (await hasComment(externalId, key)) return;
    await call(
      'add comment',
      'POST',
      `/rest/api/3/issue/${encodeURIComponent(externalId)}/comment`,
      {
        body: markdownToAdf(body),
        properties: [{ key: MARKER, value: { key } }],
      },
    );
  }

  /** A remote link on the issue; Jira updates the one with the same `globalId`. */
  async function link(externalId: string, url: string, title: string) {
    await call(
      'add link',
      'POST',
      `/rest/api/3/issue/${encodeURIComponent(externalId)}/remotelink`,
      {
        globalId: url,
        object: { url, title },
      },
    );
  }

  return {
    getMany,
    search,
    async list(rawCursor) {
      let cursor = parseCursor(rawCursor);
      // shortcut: a relative window, because absolute JQL dates use the account's time zone;
      // runner clock skew beyond the 60 s overlap can miss an update until it changes again.
      if (cursor.after === null)
        cursor = {
          ...cursor,
          minutes: cursor.since
            ? Math.ceil((Date.now() - Date.parse(cursor.since)) / 60_000) + 1
            : null,
        };
      const params = new URLSearchParams({
        jql: jql(cursor.minutes),
        fields: FIELDS,
        maxResults: String(PAGE),
      });
      if (cursor.after) params.set('nextPageToken', cursor.after);
      const response = await call('search', 'GET', `/rest/api/3/search/jql?${params}`);
      const data = await read(response, searchSchema, 'search');
      const date = new Date(response.headers.get('date') ?? Date.now());
      const passStart =
        cursor.after === null
          ? (Number.isNaN(date.getTime()) ? new Date() : date).toISOString()
          : cursor.passStart;
      const tasks = data.issues.map((issue) =>
        inFilter(issue) ? toTask(issue) : { ...toTask(issue), updateOnly: true },
      );
      if (data.nextPageToken && data.isLast !== true)
        return {
          tasks,
          cursor: JSON.stringify({ ...cursor, after: data.nextPageToken, passStart }),
          done: false,
        };
      const since = new Date(Date.parse(passStart ?? new Date().toISOString()) - SINCE_OVERLAP_MS);
      const next: Cursor = {
        since: since.toISOString(),
        minutes: null,
        after: null,
        passStart: null,
      };
      return { tasks, cursor: JSON.stringify(next), done: true };
    },
    async get(externalId) {
      const response = await call(
        'get issue',
        'GET',
        `/rest/api/3/issue/${encodeURIComponent(externalId)}?fields=${FIELDS}`,
        undefined,
        true,
      );
      if (response.status === 404) return null;
      return toTask(await read(response, issueSchema, 'get issue'));
    },
    async updateStatus(externalId, status) {
      const id = encodeURIComponent(externalId);
      const response = await call(
        'get issue',
        'GET',
        `/rest/api/3/issue/${id}?fields=status`,
        undefined,
        true,
      );
      if (response.status === 404) throw new Error(`Jira issue ${externalId} was not found`);
      const issue = await read(
        response,
        z.object({ key: z.string(), fields: z.object({ status: statusSchema }) }),
        'get issue',
      );
      const current = issue.fields.status;
      // Already mapped: also keeps a "Won't do" issue as it is when the board says done.
      if (statusOf(current) === status) return;
      const named = Object.keys(map).filter((name) => map[name] === status);
      const category = TARGET_CATEGORY[status];
      // Keeps an unmapped "In Review" from being moved to another in-progress status.
      if (!named.length && current.statusCategory.key === category) return;
      const { transitions } = await read(
        await call('transitions', 'GET', `/rest/api/3/issue/${id}/transitions`),
        transitionsSchema,
        'transitions',
      );
      const target = named.length
        ? transitions.find((t) => named.includes(t.to.name))
        : transitions.find((t) => t.to.statusCategory.key === category && !map[t.to.name]);
      if (!target)
        throw new Error(
          `Jira issue ${issue.key} has no transition to ${named.map(quote).join(' or ') || CATEGORY_NAME[category]}`,
        );
      await call('transition', 'POST', `/rest/api/3/issue/${id}/transitions`, {
        transition: { id: target.id },
      });
    },
    // #94: summary, description (Markdown to ADF) and label add/remove in one edit; Jira creates
    // a label on first use. Filter labels are never removed.
    async updateFields(externalId, fields) {
      const keep = new Set(config.labels.map((x) => x.toLowerCase()));
      const update = [
        ...fields.addLabels.map((x) => ({ add: x })),
        ...fields.removeLabels
          .filter((x) => !keep.has(x.toLowerCase()))
          .map((x) => ({ remove: x })),
      ];
      const edit = {
        fields: {
          ...(fields.title !== undefined && { summary: fields.title }),
          ...(fields.description !== undefined && {
            description: markdownToAdf(fields.description),
          }),
        },
        ...(update.length && { update: { labels: update } }),
      };
      if (!Object.keys(edit.fields).length && !update.length) return;
      const response = await call(
        'edit issue',
        'PUT',
        `/rest/api/3/issue/${encodeURIComponent(externalId)}`,
        edit,
        true,
      );
      if (response.status === 404) throw new Error(`Jira issue ${externalId} was not found`);
    },
    comment,
    link,
    listComments,
  };
}
