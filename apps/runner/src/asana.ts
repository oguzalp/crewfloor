import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import {
  asanaSourceConfigSchema,
  type ExternalTask,
  type FetchedTask,
  type TaskSource,
  type TrackerComment,
  type TaskStatus,
} from '@crewfloor/shared';
import { newestComments, parseReply, safeJson, send, trackerComment } from './tracker-http.js';

export const BASE = 'https://app.asana.com/api/1.0';
const PAGE = 100;
const SEARCH_PAGES = 5;
const STORY_SCAN_PAGES = 10;
const SINCE_OVERLAP_MS = 60_000;
const MAX_ATTEMPTS = 3;
// A longer Retry-After fails the sync with the time to retry instead of blocking the runner.
const MAX_RETRY_WAIT_S = 30;
const FIELDS =
  'name,notes,completed,modified_at,permalink_url,memberships.project.gid,memberships.section.name,tags.name';

// Asana's wire format, only the fields read here; unknown keys pass.
const taskSchema = z
  .object({
    gid: z.string().regex(/^\d+$/),
    name: z.string().nullable().optional(),
    notes: z.string().nullable().optional(),
    completed: z.boolean(),
    modified_at: z.string().optional(),
    permalink_url: z.string().url(),
    memberships: z
      .array(
        z
          .object({
            project: z.object({ gid: z.string() }).passthrough().nullable().optional(),
            section: z.object({ name: z.string() }).passthrough().nullable().optional(),
          })
          .passthrough(),
      )
      .default([]),
    tags: z
      .array(z.object({ gid: z.string().optional(), name: z.string() }).passthrough())
      .default([]),
  })
  .passthrough();
type Task = z.infer<typeof taskSchema>;
const nextPage = z.object({ offset: z.string() }).passthrough().nullable().optional();
const tasksSchema = z.object({ data: z.array(taskSchema), next_page: nextPage }).passthrough();
const taskReplySchema = z.object({ data: taskSchema }).passthrough();
const storiesSchema = z
  .object({
    data: z.array(z.object({ text: z.string().nullable().optional() }).passthrough()),
    next_page: nextPage,
  })
  .passthrough();
const threadSchema = z
  .object({
    data: z.array(
      z
        .object({
          gid: z.string(),
          resource_subtype: z.string().optional(),
          text: z.string().nullable().optional(),
          created_at: z.string(),
          created_by: z.object({ name: z.string() }).passthrough().nullable().optional(),
        })
        .passthrough(),
    ),
    next_page: nextPage,
  })
  .passthrough();
const sectionsSchema = z
  .object({ data: z.array(z.object({ gid: z.string(), name: z.string() }).passthrough()) })
  .passthrough();
const errorSchema = z
  .object({ errors: z.array(z.object({ message: z.string() }).passthrough()) })
  .passthrough();

const cursorSchema = z.object({
  since: z.string().datetime().nullable(),
  offset: z.string().nullable(),
  passStart: z.string().datetime().nullable(),
});
type Cursor = z.infer<typeof cursorSchema>;
const firstPass: Cursor = { since: null, offset: null, passStart: null };

/** A missing or unreadable cursor starts a new pass; the upsert makes re-reads harmless. */
function parseCursor(raw: string | null): Cursor {
  try {
    return raw ? cursorSchema.parse(JSON.parse(raw)) : firstPass;
  } catch {
    return firstPass;
  }
}

/** Stories are plain text: bold markers go, `[title](url)` becomes `title (url)`. */
export function markdownToPlain(markdown: string) {
  return markdown
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, title: string, url: string) =>
      title === url ? url : `${title} (${url})`,
    );
}

// Stories carry no hidden metadata, so the key travels as a short visible line.
const marker = (key: string) =>
  `Crewfloor ref ${createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
/** The marker line as read back; Notion comments carry the same one. */
export const OWN_REF = /\s*Crewfloor ref [0-9a-f]{12}\s*$/;

/** Asana tasks of one project as a task source; `request` and `wait` are seams for tests. */
export function asanaTaskSource(
  rawConfig: unknown,
  accessToken: string | undefined,
  request: typeof fetch = fetch,
  wait: (ms: number) => Promise<unknown> = sleep,
): TaskSource {
  const config = asanaSourceConfigSchema.parse(rawConfig);
  if (!accessToken) throw new Error('Asana access token is missing on this host');
  const map: Record<string, TaskStatus> = config.statusMap;

  /** One line naming the cause; never headers or the token. */
  async function httpError(response: Response, label: string) {
    const { status } = response;
    if (status === 401) return new Error('Asana rejected the access token');
    if (status === 403)
      return new Error(
        `Asana refused ${label}: check the account's access to project ${config.projectGid}`,
      );
    if (status === 404)
      return new Error(
        `Asana returned 404 for ${label}: check the project id and the account's access`,
      );
    const text = await response.text().catch(() => '');
    const message = errorSchema.safeParse(safeJson(text)).data?.errors[0]?.message ?? text;
    return new Error(`Asana ${status} for ${label}: ${message.replace(/\s+/g, ' ').slice(0, 200)}`);
  }

  /** One REST call; a short 429 waits `Retry-After` and retries, up to three attempts. */
  async function call(label: string, method: string, path: string, body?: unknown, ok404 = false) {
    for (let attempt = 1; ; attempt++) {
      const response = await send(
        'Asana',
        request,
        `${BASE}${path}`,
        {
          method,
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json',
            'User-Agent': 'crewfloor',
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify({ data: body }),
        },
        label,
      );
      if (response.status === 429) {
        const retryAfter = Number(response.headers.get('retry-after'));
        if (retryAfter > 0 && retryAfter <= MAX_RETRY_WAIT_S && attempt < MAX_ATTEMPTS) {
          await wait(retryAfter * 1000);
          continue;
        }
        const reset = new Date(Date.now() + (retryAfter > 0 ? retryAfter : 60) * 1000);
        throw new Error(`Asana rate limit reached; retry after ${reset.toISOString()}`);
      }
      if (response.ok || (ok404 && response.status === 404)) return response;
      throw await httpError(response, label);
    }
  }

  async function read<S extends z.ZodTypeAny>(response: Response, schema: S, label: string) {
    const json = safeJson(await response.text());
    if (json === undefined) throw new Error(`Asana sent invalid JSON for ${label}`);
    return parseReply('Asana', schema, json, `${label} reply`);
  }

  const sectionOf = (task: Task) =>
    task.memberships.find((m) => m.project?.gid === config.projectGid)?.section?.name ?? null;
  const statusOf = (task: Task): TaskStatus => {
    const section = sectionOf(task);
    return task.completed ? 'done' : ((section === null ? undefined : map[section]) ?? 'new');
  };
  // shortcut: section and tag filter here, because GET /tasks takes one container and ignores
  // modified_since on a section; a task moved out of the section stops syncing.
  const matches = (task: Task) =>
    (!config.section || sectionOf(task) === config.section) &&
    (!config.tag || task.tags.some((t) => t.name === config.tag));

  const toTask = (task: Task): ExternalTask => ({
    externalId: task.gid,
    url: task.permalink_url,
    title: (task.name ?? '').trim().slice(0, 200) || `Asana task ${task.gid}`,
    description: (task.notes ?? '').slice(0, 30000),
    status: statusOf(task),
    // #94: tags are the task's labels, so a board label can go back as a tag.
    labels: task.tags.map((t) => t.name.slice(0, 100)).slice(0, 100),
  });

  /** #94: the gid of the workspace tag with this name, created when the workspace has none. */
  let workspaceGid: string | undefined;
  async function tagGid(name: string) {
    if (!workspaceGid) {
      const project = await read(
        await call(
          'get project',
          'GET',
          `/projects/${encodeURIComponent(config.projectGid)}?opt_fields=workspace.gid`,
        ),
        z.object({ data: z.object({ workspace: z.object({ gid: z.string() }) }) }),
        'get project',
      );
      workspaceGid = project.data.workspace.gid;
    }
    const ws = encodeURIComponent(workspaceGid);
    const found = await read(
      await call(
        'find tag',
        'GET',
        `/workspaces/${ws}/typeahead?resource_type=tag&count=50&query=${encodeURIComponent(name)}`,
      ),
      z.object({ data: z.array(z.object({ gid: z.string(), name: z.string() }).passthrough()) }),
      'find tag',
    );
    const tag = found.data.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (tag) return tag.gid;
    const created = await read(
      await call('create tag', 'POST', '/tags', { name, workspace: workspaceGid }),
      z.object({ data: z.object({ gid: z.string() }) }),
      'create tag',
    );
    return created.data.gid;
  }

  async function getTask(gid: string) {
    const response = await call(
      'get task',
      'GET',
      `/tasks/${encodeURIComponent(gid)}?opt_fields=${FIELDS}`,
      undefined,
      true,
    );
    if (response.status === 404) return null;
    return (await read(response, taskReplySchema, 'get task')).data;
  }

  async function getMany(externalIds: string[]) {
    const found: FetchedTask[] = [];
    // shortcut: one request per pick; use Asana's /batch if picks ever strain the rate limit.
    for (const gid of externalIds.filter((x) => /^\d+$/.test(x))) {
      const task = await getTask(gid);
      if (task?.memberships.some((m) => m.project?.gid === config.projectGid))
        found.push({ task: toTask(task), updatedAt: task.modified_at ?? new Date().toISOString() });
    }
    return found;
  }

  /**
   * Titles are matched here, because Asana's task search needs a paid plan. A call reads on until a
   * page holds a match, at most `SEARCH_PAGES`.
   */
  async function search(query: string, cursor: string | null) {
    const text = query.trim().toLowerCase();
    let offset = cursor;
    let tasks: ExternalTask[] = [];
    for (let page = 0; page < SEARCH_PAGES && !tasks.length; page++) {
      const params = new URLSearchParams({
        project: config.projectGid,
        limit: String(PAGE),
        opt_fields: FIELDS,
      });
      if (offset) params.set('offset', offset);
      const response = await call('search tasks', 'GET', `/tasks?${params}`);
      const data = await read(response, tasksSchema, 'search tasks');
      tasks = data.data.filter((t) => (t.name ?? '').toLowerCase().includes(text)).map(toTask);
      offset = data.next_page?.offset ?? null;
      if (!offset) break;
    }
    return { tasks, cursor: offset, done: !offset };
  }

  /** Whether a story on the task carries this key's marker (first 1000 stories). */
  async function hasStory(gid: string, line: string) {
    let offset: string | undefined;
    for (let page = 0; page < STORY_SCAN_PAGES; page++) {
      const params = new URLSearchParams({ limit: String(PAGE), opt_fields: 'text' });
      if (offset) params.set('offset', offset);
      const label = 'stories';
      const listed = await read(
        await call(label, 'GET', `/tasks/${encodeURIComponent(gid)}/stories?${params}`),
        storiesSchema,
        label,
      );
      if (listed.data.some((s) => s.text?.includes(line))) return true;
      if (!listed.next_page) return false;
      offset = listed.next_page.offset;
    }
    return false;
  }

  /**
   * Comment stories only (the rest is activity), read oldest first. Asana keeps no edit time, so
   * `updatedAt` is the creation time; an edited text still replaces the stored one.
   */
  async function listComments(externalId: string) {
    const found: TrackerComment[] = [];
    let offset: string | undefined;
    for (let page = 0; page < STORY_SCAN_PAGES; page++) {
      const params = new URLSearchParams({
        limit: String(PAGE),
        opt_fields: 'resource_subtype,text,created_at,created_by.name',
      });
      if (offset) params.set('offset', offset);
      const label = 'stories';
      const listed = await read(
        await call(label, 'GET', `/tasks/${encodeURIComponent(externalId)}/stories?${params}`),
        threadSchema,
        label,
      );
      for (const s of listed.data)
        if (s.resource_subtype === 'comment_added')
          found.push(
            trackerComment({
              id: s.gid,
              author: s.created_by?.name ?? 'Asana',
              body: (s.text ?? '').replace(OWN_REF, ''),
              createdAt: s.created_at,
              updatedAt: s.created_at,
              origin: OWN_REF.test(s.text ?? '') ? 'crewfloor' : 'tracker',
            }),
          );
      if (!listed.next_page) return newestComments(found, false);
      offset = listed.next_page.offset;
    }
    // shortcut: past 1000 stories the newest comments go unread; ask from the end if that happens.
    return newestComments(found, true);
  }

  async function comment(externalId: string, body: string, key: string) {
    const line = marker(key);
    if (await hasStory(externalId, line)) return;
    await call('add comment', 'POST', `/tasks/${encodeURIComponent(externalId)}/stories`, {
      text: `${markdownToPlain(body)}\n\n${line}`,
    });
  }

  // shortcut: reads the first 100 sections only; page if a project ever has more.
  async function moveToSection(gid: string, names: string[]) {
    const { data } = await read(
      await call(
        'sections',
        'GET',
        `/projects/${encodeURIComponent(config.projectGid)}/sections?limit=${PAGE}&opt_fields=name`,
      ),
      sectionsSchema,
      'sections',
    );
    const target = data.find((s) => names.includes(s.name));
    if (!target)
      throw new Error(
        `Asana project has no section named ${names.map((x) => `"${x}"`).join(' or ')}`,
      );
    await call('move task', 'POST', `/sections/${encodeURIComponent(target.gid)}/addTask`, {
      task: gid,
    });
  }

  return {
    getMany,
    search,
    async list(rawCursor) {
      const cursor = parseCursor(rawCursor);
      const params = new URLSearchParams({
        project: config.projectGid,
        limit: String(PAGE),
        opt_fields: FIELDS,
      });
      // The first pass imports open tasks; later passes re-read every task changed since.
      if (cursor.since) params.set('modified_since', cursor.since);
      else params.set('completed_since', 'now');
      if (cursor.offset) params.set('offset', cursor.offset);
      const response = await call('list tasks', 'GET', `/tasks?${params}`);
      const data = await read(response, tasksSchema, 'list tasks');
      const date = new Date(response.headers.get('date') ?? Date.now());
      const passStart =
        cursor.offset === null
          ? (Number.isNaN(date.getTime()) ? new Date() : date).toISOString()
          : cursor.passStart;
      const tasks = data.data.filter(matches).map(toTask);
      if (data.next_page)
        return {
          tasks,
          cursor: JSON.stringify({ ...cursor, offset: data.next_page.offset, passStart }),
          done: false,
        };
      const since = new Date(Date.parse(passStart ?? new Date().toISOString()) - SINCE_OVERLAP_MS);
      const next: Cursor = { since: since.toISOString(), offset: null, passStart: null };
      return { tasks, cursor: JSON.stringify(next), done: true };
    },
    async get(externalId) {
      const task = await getTask(externalId);
      return task && toTask(task);
    },
    async updateStatus(externalId, status) {
      const task = await getTask(externalId);
      if (!task) throw new Error(`Asana task ${externalId} was not found`);
      if (statusOf(task) === status) return;
      const named = Object.keys(map).filter((name) => map[name] === status);
      const section = sectionOf(task);
      // An unmapped target leaves the section as it is; done and reopen still flip `completed`.
      if (named.length && !(section && named.includes(section)))
        await moveToSection(task.gid, named);
      if (task.completed !== (status === 'done'))
        await call('update task', 'PUT', `/tasks/${encodeURIComponent(task.gid)}`, {
          completed: status === 'done',
        });
    },
    // #94: name and notes in one update; tags added and removed one by one (each step is skipped
    // when already applied, so a retry is harmless). The filter tag is never removed.
    async updateFields(externalId, fields) {
      const task = await getTask(externalId);
      if (!task) throw new Error(`Asana task ${externalId} was not found`);
      const gid = encodeURIComponent(task.gid);
      if (fields.title !== undefined || fields.description !== undefined)
        await call('update task', 'PUT', `/tasks/${gid}`, {
          ...(fields.title !== undefined && { name: fields.title }),
          ...(fields.description !== undefined && { notes: fields.description }),
        });
      const key = (x: string) => x.toLowerCase();
      const has = (name: string) => task.tags.find((t) => key(t.name) === key(name));
      for (const name of fields.addLabels)
        if (!has(name))
          await call('add tag', 'POST', `/tasks/${gid}/addTag`, { tag: await tagGid(name) });
      for (const name of fields.removeLabels) {
        const tag = has(name);
        if (!tag || (config.tag && key(config.tag) === key(name))) continue;
        await call('remove tag', 'POST', `/tasks/${gid}/removeTag`, {
          tag: tag.gid ?? (await tagGid(name)),
        });
      }
    },
    comment,
    link: (externalId, url, title, key) => comment(externalId, `[${title}](${url})`, key),
    listComments,
  };
}
