import { z } from 'zod';
import { credentialCarrierSchema } from './sealed';
import { taskPrioritySchema } from './task-priority';

export const taskStatusSchema = z.enum(['new', 'in_progress', 'blocked', 'review', 'done']);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

/** Fixed id of the seeded source every local task belongs to (migration 0005). */
export const LOCAL_TASK_SOURCE_ID = '00000000-0000-0000-0000-000000000001';

export const externalTaskSchema = z.object({
  externalId: z.string().min(1).max(200),
  url: z.string().url().max(1000),
  // #136: the key people type for it (Linear identifier, GitHub #n, Jira key); absent when none.
  key: z.string().trim().min(1).max(100).optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(30000),
  // The adapter maps the tracker's state to a Crewfloor status.
  status: taskStatusSchema,
  // External ids of the tasks blocking this one (Linear); absent = read `Depends on #n` lines.
  blockedBy: z.array(z.string().min(1).max(200)).max(50).optional(),
  // GitHub and Linear (#24); a batch filters and excludes by them (#133).
  labels: z.array(z.string().max(100)).max(100).optional(),
  milestone: z.number().int().positive().nullable().optional(),
  // #227: absent = this tracker gives none (only Linear does), so the board's stays.
  priority: taskPrioritySchema.optional(),
  // #227: an issue read again only for its priority; nothing else of a known task changes.
  priorityOnly: z.boolean().optional(),
  // A known task that left the source's filter (say, moved from Todo to In Progress): Crewfloor
  // updates it when it already has it, and never imports it as a new task.
  updateOnly: z.boolean().optional(),
  // #219: the tracker's mapping names another state for this status, so it shows on the board but
  // starts no workflow by its trigger.
  statusInferred: z.boolean().optional(),
});
export type ExternalTask = z.infer<typeof externalTaskSchema>;

export const syncPageSchema = z.object({
  tasks: z.array(externalTaskSchema).max(100),
  // Opaque to Crewfloor; only the adapter reads it.
  cursor: z.string().max(2000).nullable(),
  done: z.boolean(),
});
export type SyncPage = z.infer<typeof syncPageSchema>;

/** A thread holds at most this many comments, the newest; older ones are not read. */
export const COMMENT_LIMIT = 100;
export const trackerCommentSchema = z.object({
  id: z.string().min(1).max(200),
  author: z.string().max(200),
  // Markdown, as the tracker gives it (Jira's ADF is converted on the host).
  body: z.string().max(30000),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  // `crewfloor` = posted by Crewfloor itself, recognised by the adapter's marker.
  origin: z.enum(['tracker', 'crewfloor']),
});
export type TrackerComment = z.infer<typeof trackerCommentSchema>;
export const commentListSchema = z.object({
  comments: z.array(trackerCommentSchema).max(COMMENT_LIMIT),
  // The tracker had more than were read, so a comment missing from the list may still exist.
  truncated: z.boolean(),
});
export type CommentList = z.infer<typeof commentListSchema>;
/** One task's thread as the runner posts it. */
export const taskCommentsSyncSchema = commentListSchema.extend({
  externalId: z.string().min(1).max(200),
});
export type TaskCommentsSync = z.infer<typeof taskCommentsSyncSchema>;

/** Items one `pick` source may hold, and one `getMany` call or import request may carry. */
export const PICK_LIMIT = 200;
export const PICK_BATCH = 100;
/** A picked item with the tracker's edit time, which says whether its comments are worth reading. */
export type FetchedTask = { task: ExternalTask; updatedAt: string };

/** One tracker behind a uniform shape; adapters run on the host runner, which holds the secret. */
export interface TaskSource {
  /** Tasks changed since `cursor` (null = from the start). Must be safe to repeat from the same cursor. */
  list(cursor: string | null): Promise<SyncPage>;
  get(externalId: string): Promise<ExternalTask | null>;
  /**
   * At most `PICK_BATCH` items of this container, whatever the filters. An id that is gone, belongs
   * elsewhere or is not an id of this tracker is left out, so one bad pick cannot fail the sync.
   */
  getMany(externalIds: string[]): Promise<FetchedTask[]>;
  /** One page of the container's items matching `query` (empty = all); filters are not applied. */
  search(query: string, cursor: string | null): Promise<SyncPage>;
  updateStatus(externalId: string, status: TaskStatus): Promise<void>;
  /** Must post at most once per `key`, also when retried after a lost reply. */
  comment(externalId: string, body: string, key: string): Promise<void>;
  /** Must add at most one link per `key`, also when retried after a lost reply. */
  link(externalId: string, url: string, title: string, key: string): Promise<void>;
  /**
   * #94: writes board edits back: the given title and description, and adds or removes the given
   * labels (others stay). Must be safe to repeat. A field the tracker has no place for throws.
   */
  updateFields(externalId: string, fields: TaskFields): Promise<void>;
  /** The newest `COMMENT_LIMIT` comments, oldest first; the whole thread each time, so edits and deletes show. */
  listComments(externalId: string): Promise<CommentList>;
}

export const outboxOps = ['status', 'comment', 'link', 'fields'] as const;
export const outboxItemSchema = z.object({
  id: z.guid(),
  externalId: z.string().min(1).max(200),
  op: z.enum(outboxOps),
  payload: z.record(z.string(), z.unknown()),
  key: z.string().max(200).nullable(),
});
export type OutboxItem = z.infer<typeof outboxItemSchema>;

/** Payload of each outbound op; the runner validates it before calling the tracker. */
export const outboxPayloadSchemas = {
  // #218: `reopen` = a person moved a done task back; without it a closed item stays closed.
  status: z.object({ status: taskStatusSchema, reopen: z.boolean().optional() }),
  comment: z.object({ body: z.string().min(1).max(30000) }),
  link: z.object({ url: z.string().url().max(1000), title: z.string().max(200).optional() }),
  // #94: board edits against the tracker's last imported values; labels as a change, not a set.
  fields: z.object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(30000).optional(),
    addLabels: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
    removeLabels: z.array(z.string().trim().min(1).max(100)).max(100).default([]),
  }),
};
export type TaskFields = z.infer<typeof outboxPayloadSchemas.fields>;

/** Why a whole sync attempt failed (as opposed to one outbox item). */
/** Names the sync lease a page or failure belongs to (#53); runners from before it send none. */
const leaseId = z.guid().optional();
export const taskSourceFailureSchema = z.object({ error: z.string().min(1).max(1000), leaseId });

export const taskSourceSyncCommandSchema = z.object({
  sourceId: z.guid(),
  kind: z.string().min(1).max(50),
  config: z.record(z.string(), z.unknown()),
  connection: credentialCarrierSchema.nullable(),
  cursor: z.string().max(2000).nullable(),
  outbox: z.array(outboxItemSchema).max(50),
  // External ids of in-progress and review tasks, whose comments are read every pass.
  active: z.array(z.string().min(1).max(200)).max(100).default([]),
  // `pick` mode: sync only the picked items. Otherwise they are read on top of what matches.
  pickOnly: z.boolean().default(false),
  picked: z.array(z.string().min(1).max(200)).max(PICK_LIMIT).default([]),
  // Comments are read for picks not imported yet and for those edited since `pickedSince`.
  fresh: z.array(z.string().min(1).max(200)).max(PICK_LIMIT).default([]),
  pickedSince: z.string().datetime().nullable().default(null),
  // Tasks of this source a webhook named (#68): re-read with their comments ahead of the list pass.
  hinted: z.array(z.string().min(1).max(200)).max(100).default([]),
  leaseId,
});
export type TaskSourceSyncCommand = z.infer<typeof taskSourceSyncCommandSchema>;

export const taskSourceSyncResultSchema = syncPageSchema.extend({
  leaseId,
  delivered: z.array(z.guid()).max(50).default([]),
  failed: z
    .array(z.object({ id: z.guid(), error: z.string().max(1000) }))
    .max(50)
    .default([]),
});
export type TaskSourceSyncResult = z.input<typeof taskSourceSyncResultSchema>;

/** Most filter labels per tracker; the wizard names the limit before Preview would be refused. */
export const LABEL_LIMITS = { github: 50, linear: 10, jira: 10 } as const;
/** Most entries in Linear's leave-out lists and in Jira's status filter. */
export const FILTER_LIMIT = 20;
const atMost = (max: number, what: string) => [max, `Pick at most ${max} ${what}`] as const;

const githubLabel = z.string().trim().min(1).max(50);
/** Which issues a GitHub source takes; `every_issue` is said outright, never the absence of a filter. */
export const githubMatchSchema = z.enum(['all_labels', 'any_label', 'every_issue']);
export type GithubMatch = z.infer<typeof githubMatchSchema>;
/** One GitHub repository, narrowed by labels (`match`) and/or a milestone number. */
export const githubSourceConfigSchema = z
  .object({
    owner: z.string().regex(/^[A-Za-z0-9-]{1,39}$/, 'Use a GitHub owner such as octocat'),
    repo: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/, 'Use a GitHub repository name'),
    match: githubMatchSchema.default('all_labels'),
    labels: z
      .array(githubLabel)
      .max(...atMost(LABEL_LIMITS.github, 'labels'))
      .default([]),
    milestone: z.number().int().positive().nullable().default(null),
    statusLabels: z
      .object({
        in_progress: githubLabel.optional(),
        blocked: githubLabel.optional(),
        review: githubLabel.optional(),
      })
      .strict()
      .default({}),
  })
  .superRefine((x, c) => {
    if (x.match === 'every_issue' && x.labels.length)
      c.addIssue({ code: 'custom', message: 'Importing every issue takes no filter labels' });
    // Swapping such a label on a status change would drop the issue out of the import.
    for (const label of Object.values(x.statusLabels))
      if (label && x.labels.includes(label))
        c.addIssue({
          code: 'custom',
          message: `Status label "${label}" is also a filter label`,
        });
  });
export type GithubSourceConfig = z.infer<typeof githubSourceConfigSchema>;

const linearStateName = z.string().trim().min(1).max(50);
/**
 * One Linear project within one team, narrowed by labels (all must match) and, since #24, without
 * issues that carry any `excludeLabels` or sit in an `excludeStates` state (for example Backlog).
 * Status names are optional overrides of the state-type mapping.
 */
export const linearSourceConfigSchema = z.object({
  teamKey: z.string().regex(/^[A-Za-z0-9]{1,10}$/, 'Use a Linear team key such as ENG'),
  projectId: z.guid('Use the Linear project UUID'),
  labels: z
    .array(z.string().trim().min(1).max(100))
    .max(...atMost(LABEL_LIMITS.linear, 'labels'))
    .default([]),
  excludeLabels: z
    .array(z.string().trim().min(1).max(100))
    .max(...atMost(FILTER_LIMIT, 'labels to leave out'))
    .default([]),
  excludeStates: z
    .array(linearStateName)
    .max(...atMost(FILTER_LIMIT, 'states to leave out'))
    .default([]),
  statusStates: z
    .object({
      in_progress: linearStateName.optional(),
      blocked: linearStateName.optional(),
      review: linearStateName.optional(),
    })
    .strict()
    .default({}),
});
export type LinearSourceConfig = z.infer<typeof linearSourceConfigSchema>;

const jiraStatusName = z.string().trim().min(1).max(100);
/**
 * One Jira Cloud project, narrowed by labels (all must match) and/or status names. `statusMap`
 * maps Jira status names to Crewfloor statuses; unmapped ones follow their status category.
 * The API token stays on the host; `email` is the account it belongs to, null with an OAuth
 * connection (#9).
 */
export const jiraSourceConfigSchema = z.object({
  // Only Atlassian's own hosts: the runner sends the token to this site.
  site: z
    .string()
    .regex(
      /^[a-z0-9][a-z0-9-]{0,62}\.atlassian\.net$/,
      'Use a Jira site such as acme.atlassian.net',
    ),
  email: z
    .string()
    .trim()
    .email('Use the email of the Atlassian account')
    .max(200)
    .nullable()
    .default(null),
  projectKey: z.string().regex(/^[A-Z][A-Z0-9_]{1,49}$/, 'Use a Jira project key such as ENG'),
  labels: z
    .array(z.string().regex(/^[^\s"\\]{1,100}$/, 'Jira labels have no spaces'))
    .max(...atMost(LABEL_LIMITS.jira, 'labels'))
    .default([]),
  statuses: z
    .array(jiraStatusName)
    .max(...atMost(FILTER_LIMIT, 'statuses'))
    .default([]),
  statusMap: z
    .record(jiraStatusName, taskStatusSchema)
    .refine((x) => Object.keys(x).length <= 50, 'Map at most 50 Jira statuses')
    .default({}),
});
export type JiraSourceConfig = z.infer<typeof jiraSourceConfigSchema>;

const asanaName = z.string().trim().min(1).max(100);
/**
 * One Asana project, narrowed by a section and/or a tag name. `statusMap` maps section names to
 * Crewfloor statuses; a completed task is always done, an unmapped section is new.
 */
export const asanaSourceConfigSchema = z.object({
  projectGid: z
    .string()
    .regex(/^\d{1,30}$/, 'Use the Asana project id, the number in the project URL'),
  section: asanaName.nullable().default(null),
  tag: asanaName.nullable().default(null),
  statusMap: z
    .record(asanaName, taskStatusSchema)
    .refine((x) => Object.keys(x).length <= 50, 'Map at most 50 Asana sections')
    .default({}),
});
export type AsanaSourceConfig = z.infer<typeof asanaSourceConfigSchema>;

const notionName = z.string().trim().min(1).max(100);
/**
 * One Notion database. `statusProperty` is a Status or Select property; `statusMap` maps its option
 * names to Crewfloor statuses (unmapped is new). The optional filter keeps pages whose Select,
 * Status or Multi-select property `filterProperty` holds the option `filterValue`.
 */
export const notionSourceConfigSchema = z
  .object({
    databaseId: z
      .string()
      .trim()
      .transform((x) => x.replace(/-/g, '').toLowerCase())
      .pipe(z.string().regex(/^[0-9a-f]{32}$/, 'Use the Notion database id, 32 hex characters')),
    statusProperty: notionName.default('Status'),
    filterProperty: notionName.nullable().default(null),
    filterValue: notionName.nullable().default(null),
    statusMap: z
      .record(notionName, taskStatusSchema)
      .refine((x) => Object.keys(x).length <= 50, 'Map at most 50 Notion options')
      .default({}),
  })
  .refine((c) => (c.filterProperty === null) === (c.filterValue === null), {
    message: 'Set both the filter property and its value, or neither',
    path: ['filterValue'],
  });
export type NotionSourceConfig = z.infer<typeof notionSourceConfigSchema>;

const sourceName = z.string().trim().min(1).max(100);
const syncInterval = z.number().int().min(1).max(1440);
const importMode = z.enum(['filter', 'pick']);
const common = {
  name: sourceName,
  connectionId: z.guid(),
  syncIntervalMinutes: syncInterval.optional(),
  importMode: importMode.optional(),
};
const sourceInput = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('github'),
    ...common,
    config: githubSourceConfigSchema,
  }),
  z.object({
    kind: z.literal('linear'),
    ...common,
    config: linearSourceConfigSchema,
  }),
  z.object({
    kind: z.literal('jira'),
    ...common,
    config: jiraSourceConfigSchema,
  }),
  z.object({
    kind: z.literal('asana'),
    ...common,
    config: asanaSourceConfigSchema,
  }),
  z.object({
    kind: z.literal('notion'),
    ...common,
    config: notionSourceConfigSchema,
  }),
]);
export const taskSourceInputSchema = sourceInput.superRefine((x, c) => {
  // The whole repository is imported only when asked for by name (`every_issue`).
  if (
    x.kind === 'github' &&
    x.importMode !== 'pick' &&
    x.config.match !== 'every_issue' &&
    !x.config.labels.length &&
    x.config.milestone === null
  )
    c.addIssue({ code: 'custom', message: 'Pick a label or a milestone, or every issue' });
});
export const taskLinkImportSchema = z.object({ link: z.string().trim().min(1).max(1000) });
export const taskSourceImportSchema = z.object({
  externalIds: z.array(z.string().min(1).max(200)).min(1).max(PICK_BATCH),
});
export const taskSourcePatchSchema = z
  .object({
    name: sourceName,
    connectionId: z.guid(),
    config: z.record(z.string(), z.unknown()),
    syncIntervalMinutes: syncInterval,
    importMode,
    // Sealed on the control plane and never returned (#68); null clears it.
    webhookSecret: z.string().min(8).max(500).nullable(),
  })
  .partial();
