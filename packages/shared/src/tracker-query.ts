import { z } from 'zod';
import { credentialCarrierSchema } from './sealed';
import { jiraSourceConfigSchema, taskStatusSchema } from './task-sources';

/** What each tracker can list for the Add tracker wizard; the first entry needs no `parent`. */
export const trackerLists = {
  github: ['repos', 'labels', 'milestones', 'states'],
  linear: ['teams', 'projects', 'states', 'labels'],
  jira: ['projects', 'statuses'],
  asana: ['projects', 'sections', 'tags'],
  notion: ['databases', 'properties'],
} as const;
export const trackerKindSchema = z.enum(['github', 'linear', 'jira', 'asana', 'notion']);
export type TrackerKind = z.infer<typeof trackerKindSchema>;

const discoverShape = {
  kind: trackerKindSchema,
  what: z.string().max(20),
  // GitHub `owner/repo`, Linear team key, Jira project key, Asana project id, Notion database id.
  parent: z.string().min(1).max(200).optional(),
  // Jira needs the site, and the account of an API token, before any project is picked.
  jira: jiraSourceConfigSchema.pick({ site: true, email: true }).optional(),
};
function checkDiscover(
  x: { kind: TrackerKind; what: string; parent?: string; jira?: object },
  c: z.RefinementCtx,
) {
  const lists: readonly string[] = trackerLists[x.kind];
  const fail = (message: string) => c.addIssue({ code: 'custom', message });
  if (!lists.includes(x.what)) fail(`${x.kind} cannot list "${x.what}"`);
  else if (x.what !== lists[0] && !x.parent) fail(`Listing ${x.what} needs a parent`);
  if (x.kind === 'jira' && !x.jira) fail('Jira needs its site');
}

/** Body of `POST /task-sources/discover`. */
export const trackerDiscoverSchema = z
  .object({ ...discoverShape, connectionId: z.guid() })
  .superRefine(checkDiscover);

const searchShape = {
  query: z.string().trim().max(200).default(''),
  // Opaque; the previous reply's `cursor`.
  cursor: z.string().max(2000).nullable().default(null),
};
export const trackerSearchSchema = z.object(searchShape);

export const trackerQueryCommandSchema = z.object({
  connection: credentialCarrierSchema,
  query: z.union([
    z.object({ op: z.literal('discover'), ...discoverShape }),
    z.object({
      op: z.literal('preview'),
      kind: trackerKindSchema,
      config: z.record(z.string(), z.unknown()),
    }),
    z.object({
      op: z.literal('search'),
      kind: trackerKindSchema,
      config: z.record(z.string(), z.unknown()),
      ...searchShape,
    }),
    // One item by what a pasted link names: an id, or a Linear or Jira key.
    z.object({
      op: z.literal('lookup'),
      kind: trackerKindSchema,
      config: z.record(z.string(), z.unknown()),
      ref: z.string().min(1).max(200),
    }),
  ]),
});
export type TrackerQuery = z.infer<typeof trackerQueryCommandSchema>['query'];

export const DISCOVER_LIMIT = 500;
export const PREVIEW_LIMIT = 20;
export const discoveredItemSchema = z.object({
  // The value the source config takes.
  id: z.string().min(1).max(200),
  name: z.string().max(200),
  // `type`/`category` pre-fill the status mapping; `options` are a Notion property's choices.
  extra: z
    .object({
      type: z.string().max(50).optional(),
      options: z.array(z.string().max(100)).max(100).optional(),
    })
    .optional(),
});
export type DiscoveredItem = z.infer<typeof discoveredItemSchema>;

/** The runner's answer; it is passed on to the waiting request and never stored. */
export const trackerQueryResultSchema = z.object({
  items: z.array(discoveredItemSchema).max(DISCOVER_LIMIT).optional(),
  tasks: z
    .array(
      z.object({
        externalId: z.string().max(200),
        url: z.string().url().max(1000),
        title: z.string().max(200),
        status: taskStatusSchema,
      }),
    )
    // A preview sends `PREVIEW_LIMIT`; a search page can hold one tracker page.
    .max(100)
    .optional(),
  // A search's next page; null or absent = no more.
  cursor: z.string().max(2000).nullable().optional(),
  // The tracker had more than are shown.
  truncated: z.boolean().default(false),
  error: z.string().max(1000).optional(),
});
export type TrackerQueryResult = z.input<typeof trackerQueryResultSchema>;
