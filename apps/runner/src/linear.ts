import { z } from 'zod';
import {
  linearSourceConfigSchema,
  PICK_BATCH,
  type ExternalTask,
  type TaskSource,
  type TrackerComment,
  type TaskStatus,
} from '@crewfloor/shared';
import { linearCommentId } from '@crewfloor/shared/uuid-from';
import {
  applyLabelChange,
  newestComments,
  parseReply,
  safeJson,
  send,
  trackerComment,
} from './tracker-http.js';

export const API = 'https://api.linear.app/graphql';
const SINCE_OVERLAP_MS = 60_000;
const SEARCH_PAGE = 50;
const CLOSED_TYPES = ['completed', 'canceled', 'duplicate'];
// Default target state types per status, tried in order; `position` picks within a type.
const TARGET_TYPES: Record<TaskStatus, string[]> = {
  done: ['completed'],
  new: ['unstarted', 'backlog'],
  in_progress: ['started'],
  review: ['started'],
  blocked: ['started'],
};

// Linear's `priority` is a number; 0 is No priority.
const PRIORITIES = ['none', 'urgent', 'high', 'medium', 'low'] as const;

const STATE = 'id name type position';
// An incoming `blocks` relation names a blocker in `issue` (relation types: blocks, duplicate, related, similar).
const ISSUE = `id identifier title description url updatedAt priority state { ${STATE} } labels(first: 50) { nodes { name } }
  inverseRelations(first: 50) { nodes { type issue { id } } }`;
const LIST_ISSUES = `query ListIssues($teamKey: String!, $projectId: String!, $filter: IssueFilter!, $after: String) {
  teams(filter: { key: { eq: $teamKey } }) { nodes { id } }
  project(id: $projectId) { id }
  issues(first: 100, after: $after, filter: $filter) { nodes { ${ISSUE} } pageInfo { hasNextPage endCursor } }
}`;
const GET_ISSUE = `query GetIssue($id: ID!) { issues(first: 1, filter: { id: { eq: $id } }) { nodes { ${ISSUE} } } }`;
const FIND_ISSUES = `query FindIssues($filter: IssueFilter!, $first: Int!, $after: String) {
  issues(first: $first, after: $after, filter: $filter, orderBy: updatedAt) { nodes { ${ISSUE} } pageInfo { hasNextPage endCursor } }
}`;
const ISSUE_STATES = `query IssueStates($id: ID!) {
  issues(first: 1, filter: { id: { eq: $id } }) { nodes { id state { ${STATE} } team { states(first: 100) { nodes { ${STATE} } } } } }
}`;
const UPDATE_STATE = `mutation UpdateIssueState($id: String!, $stateId: String!) {
  issueUpdate(id: $id, input: { stateId: $stateId }) { success }
}`;
// #94: the issue's labels with ids, and the labels it may take (its team's and the workspace's).
const ISSUE_LABELS = `query IssueLabels($id: ID!) {
  issues(first: 1, filter: { id: { eq: $id } }) { nodes { id labels(first: 100) { nodes { id name } }
    team { id labels(first: 250) { nodes { id name } } } } }
  issueLabels(first: 250, filter: { team: { null: true } }) { nodes { id name } }
}`;
const CREATE_LABEL = `mutation CreateLabel($input: IssueLabelCreateInput!) {
  issueLabelCreate(input: $input) { success issueLabel { id } }
}`;
const UPDATE_ISSUE = `mutation UpdateIssue($id: String!, $input: IssueUpdateInput!) {
  issueUpdate(id: $id, input: $input) { success }
}`;
const FIND_COMMENT = `query FindComment($id: ID!) { comments(first: 1, filter: { id: { eq: $id } }) { nodes { id } } }`;
const ISSUE_COMMENTS = `query IssueComments($id: String!, $after: String) {
  issue(id: $id) { comments(first: 100, after: $after) {
    nodes { id body createdAt updatedAt user { name displayName } }
    pageInfo { hasNextPage endCursor }
  } }
}`;
const COMMENT_PAGES = 10;
// Linear keeps one attachment per issue and URL, so a retried push updates it.
const CREATE_ATTACHMENT = `mutation CreateAttachment($input: AttachmentCreateInput!) { attachmentCreate(input: $input) { success } }`;
const CREATE_COMMENT = `mutation CreateComment($input: CommentCreateInput!) { commentCreate(input: $input) { success } }`;

// Linear's wire format, only the fields read here; unknown keys pass.
const nodes = <S extends z.ZodTypeAny>(node: S) => z.object({ nodes: z.array(node) }).passthrough();
const stateSchema = z
  .object({ id: z.string(), name: z.string(), type: z.string(), position: z.number() })
  .passthrough();
type State = z.infer<typeof stateSchema>;
const issueSchema = z
  .object({
    id: z.string(),
    identifier: z.string(),
    title: z.string(),
    description: z.string().nullable(),
    url: z.string().url(),
    updatedAt: z.string(),
    priority: z.number().optional(),
    state: stateSchema,
    labels: nodes(z.object({ name: z.string() }).passthrough()).optional(),
    inverseRelations: nodes(
      z.object({ type: z.string(), issue: z.object({ id: z.string() }) }).passthrough(),
    ).optional(),
  })
  .passthrough();
type Issue = z.infer<typeof issueSchema>;
const listSchema = z.object({
  teams: nodes(z.object({ id: z.string() })),
  issues: nodes(issueSchema).extend({
    pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
  }),
});
const issueStatesSchema = z.object({
  issues: nodes(
    z.object({ state: stateSchema, team: z.object({ states: nodes(stateSchema) }) }).passthrough(),
  ),
});
const errorsSchema = z.object({
  errors: z.array(
    z
      .object({
        message: z.string(),
        extensions: z.object({ code: z.string().optional() }).passthrough().optional(),
      })
      .passthrough(),
  ),
});
const foundSchema = z.object({
  issues: z.object({
    nodes: z.array(issueSchema),
    pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
  }),
});
const success = z.object({ success: z.boolean() });
const labelSchema = z.object({ id: z.string(), name: z.string() }).passthrough();
const issueLabelsSchema = z.object({
  issues: nodes(
    z
      .object({
        id: z.string(),
        labels: nodes(labelSchema),
        team: z.object({ id: z.string(), labels: nodes(labelSchema) }).passthrough(),
      })
      .passthrough(),
  ),
  issueLabels: nodes(labelSchema),
});
const threadSchema = z.object({
  issue: z.object({
    comments: nodes(
      z
        .object({
          id: z.string(),
          body: z.string(),
          createdAt: z.string(),
          updatedAt: z.string(),
          user: z
            .object({ name: z.string(), displayName: z.string().optional() })
            .passthrough()
            .nullable()
            .optional(),
        })
        .passthrough(),
    ).extend({
      pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }),
    }),
  }),
});

const cursorSchema = z.object({
  since: z.string().datetime().nullable(),
  after: z.string().nullable(),
  passStart: z.string().datetime().nullable(),
  // #227: set once a whole pass has read priorities. A cursor from before that lacks it, and its
  // next pass also re-reads the open issues, for their priority only.
  priorities: z.literal(true).optional(),
});
type Cursor = z.infer<typeof cursorSchema>;
const firstPass: Cursor = { since: null, after: null, passStart: null };

/** A missing or unreadable cursor starts a new pass; the upsert makes re-reads harmless. */
function parseCursor(raw: string | null): Cursor {
  try {
    return raw ? cursorSchema.parse(JSON.parse(raw)) : firstPass;
  } catch {
    return firstPass;
  }
}

// `Retry-After` is seconds; Linear's own reset header is epoch milliseconds.
function rateLimitReset(headers: Headers) {
  const retryAfter = Number(headers.get('retry-after'));
  if (retryAfter > 0) return new Date(Date.now() + retryAfter * 1000);
  const reset = Number(headers.get('x-ratelimit-requests-reset'));
  return new Date(reset > 0 ? reset : Date.now() + 60_000);
}

function statusOf(state: State, names: Partial<Record<TaskStatus, string>>): TaskStatus {
  if (CLOSED_TYPES.includes(state.type)) return 'done';
  for (const status of ['blocked', 'review', 'in_progress'] as const)
    if (names[status] === state.name) return status;
  return state.type === 'started' ? 'in_progress' : 'new';
}

/** #219: a started state other than the one named for in progress, such as "In Testing". */
const isInferred = (state: State, names: Partial<Record<TaskStatus, string>>) =>
  !!names.in_progress &&
  names.in_progress !== state.name &&
  statusOf(state, names) === 'in_progress';

/** Linear issues of one team's project as a task source; `request` is the seam for fixtures. */
export function linearTaskSource(
  rawConfig: unknown,
  apiKey: string | undefined,
  request: typeof fetch = fetch,
): TaskSource {
  const config = linearSourceConfigSchema.parse(rawConfig);
  if (!apiKey) throw new Error('Linear API key is missing on this host');
  const key: string = apiKey;
  const names: Partial<Record<TaskStatus, string>> = config.statusStates;

  /** One GraphQL operation; every failure is one line without the key or headers. */
  async function gql<S extends z.ZodTypeAny>(
    operationName: string,
    query: string,
    variables: Record<string, unknown>,
    schema: S,
  ): Promise<{ data: z.infer<S>; response: Response }> {
    const response = await send(
      'Linear',
      request,
      API,
      {
        method: 'POST',
        // Personal API keys go without `Bearer`.
        headers: {
          Authorization: key,
          'Content-Type': 'application/json',
          'User-Agent': 'crewfloor',
        },
        body: JSON.stringify({ operationName, query, variables }),
      },
      operationName,
    );
    const json = safeJson(await response.text());
    // GraphQL errors arrive with 200 or 400, so they are read before the status.
    const errors = errorsSchema.safeParse(json).data?.errors ?? [];
    const codes = errors.map((x) => x.extensions?.code ?? '');
    if (response.status === 429 || codes.includes('RATELIMITED'))
      throw new Error(
        `Linear rate limit reached; retry after ${rateLimitReset(response.headers).toISOString()}`,
      );
    if (response.status === 401 || codes.some((x) => x.includes('AUTHENTICATION')))
      throw new Error('Linear rejected the API key');
    if (errors.length)
      throw new Error(
        `Linear ${operationName}: ${errors[0].message.replace(/\s+/g, ' ').slice(0, 200)}`,
      );
    if (!response.ok) throw new Error(`Linear ${response.status} for ${operationName}`);
    if (json === undefined) throw new Error(`Linear sent invalid JSON for ${operationName}`);
    const reply = parseReply('Linear', z.object({ data: schema }), json, `${operationName} reply`);
    // zod 4 cannot resolve the output of an object built from a generic schema.
    return { data: (reply as { data: z.infer<S> }).data, response };
  }

  const toTask = (issue: Issue): ExternalTask => ({
    externalId: issue.id,
    key: issue.identifier,
    url: issue.url,
    title: issue.title.trim().slice(0, 200) || issue.identifier,
    description: (issue.description ?? '').slice(0, 30000),
    status: statusOf(issue.state, names),
    ...(isInferred(issue.state, names) && { statusInferred: true }),
    labels: (issue.labels?.nodes ?? []).map((x) => x.name.slice(0, 100)).slice(0, 100),
    ...(issue.priority !== undefined && { priority: PRIORITIES[issue.priority] ?? 'none' }),
    blockedBy: (issue.inverseRelations?.nodes ?? [])
      .filter((x) => x.type === 'blocks')
      .map((x) => x.issue.id),
  });

  const container = {
    team: { key: { eq: config.teamKey } },
    project: { id: { eq: config.projectId } },
  };
  // #24: issues a source leaves out, on every pass and in pick search; never closed states.
  const excluded = [
    ...(config.excludeLabels.length
      ? [{ labels: { every: { name: { nin: config.excludeLabels } } } }]
      : []),
    ...(config.excludeStates.length ? [{ state: { name: { nin: config.excludeStates } } }] : []),
  ];
  /** Whether an issue passes the source's own filter (labels, excluded labels and states). */
  const matches = (issue: Issue) => {
    const names = (issue.labels?.nodes ?? []).map((x) => x.name);
    return (
      config.labels.every((x) => names.includes(x)) &&
      !names.some((x) => config.excludeLabels.includes(x)) &&
      !config.excludeStates.includes(issue.state.name)
    );
  };
  const findIssues = async (filter: object, first: number, after: string | null) =>
    (await gql('FindIssues', FIND_ISSUES, { filter, first, after }, foundSchema)).data.issues;

  async function getMany(externalIds: string[]) {
    // One malformed id would fail the whole query.
    const ids = externalIds.filter((x) => z.guid().safeParse(x).success);
    if (!ids.length) return [];
    const { nodes } = await findIssues({ ...container, id: { in: ids } }, PICK_BATCH, null);
    return nodes.map((issue) => ({ task: toTask(issue), updatedAt: issue.updatedAt }));
  }

  async function search(query: string, cursor: string | null) {
    const text = query.trim();
    // `ENG-12` or `12` also finds the issue by its number.
    const number = new RegExp(`^(?:${config.teamKey}-)?(\\d{1,9})$`, 'i').exec(text)?.[1];
    const or = [
      { title: { containsIgnoreCase: text } },
      { description: { containsIgnoreCase: text } },
      ...(number ? [{ number: { eq: Number(number) } }] : []),
    ];
    const { nodes, pageInfo } = await findIssues(
      { ...container, ...(text ? { or } : {}), ...(excluded.length ? { and: excluded } : {}) },
      SEARCH_PAGE,
      cursor,
    );
    const next = pageInfo.hasNextPage ? pageInfo.endCursor : null;
    return { tasks: nodes.map(toTask), cursor: next, done: !next };
  }

  async function comment(externalId: string, body: string, key: string) {
    const id = linearCommentId(externalId, key);
    const found = await gql(
      'FindComment',
      FIND_COMMENT,
      { id },
      z.object({ comments: nodes(z.object({ id: z.string() })) }),
    );
    if (found.data.comments.nodes.length) return;
    const { data } = await gql(
      'CreateComment',
      CREATE_COMMENT,
      { input: { id, issueId: externalId, body } },
      z.object({ commentCreate: success }),
    );
    if (!data.commentCreate.success)
      throw new Error(`Linear did not create the comment on ${externalId}`);
  }

  async function link(externalId: string, url: string, title: string) {
    const { data } = await gql(
      'CreateAttachment',
      CREATE_ATTACHMENT,
      { input: { issueId: externalId, url, title } },
      z.object({ attachmentCreate: success }),
    );
    if (!data.attachmentCreate.success)
      throw new Error(`Linear did not add the link on ${externalId}`);
  }

  /**
   * Pages through the thread (order is not relied on) and keeps the newest 100. Crewfloor's own
   * comments carry an id derived from the outbox key, which the API recognises.
   */
  async function listComments(externalId: string) {
    const found: TrackerComment[] = [];
    let after: string | null = null;
    for (let i = 0; i < COMMENT_PAGES; i++) {
      const reply: { data: z.infer<typeof threadSchema> } = await gql(
        'IssueComments',
        ISSUE_COMMENTS,
        { id: externalId, after },
        threadSchema,
      );
      const { nodes: comments, pageInfo } = reply.data.issue.comments;
      for (const c of comments)
        found.push(
          trackerComment({
            id: c.id,
            author: c.user?.displayName || c.user?.name || 'Linear',
            body: c.body,
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
            origin: 'tracker',
          }),
        );
      if (!pageInfo.hasNextPage || !pageInfo.endCursor) return newestComments(found, false);
      after = pageInfo.endCursor;
    }
    // shortcut: past 1000 comments the newest may be unread if Linear pages oldest first.
    return newestComments(found, true);
  }

  return {
    getMany,
    search,
    async list(rawCursor) {
      const cursor = parseCursor(rawCursor);
      // The first pass imports open issues that match the filter. Later passes re-read every
      // issue updated since, filter or not: one that left it (Todo → In Progress while only Todo
      // is imported) must still update its task, or a status trigger never sees the move.
      const narrow =
        config.labels.length || excluded.length
          ? {
              and: [
                ...config.labels.map((name) => ({ labels: { some: { name: { eq: name } } } })),
                ...excluded,
              ],
            }
          : {};
      const open = { state: { type: { nin: CLOSED_TYPES } } };
      const updated = { updatedAt: { gte: cursor.since } };
      const filter = {
        team: { key: { eq: config.teamKey } },
        project: { id: { eq: config.projectId } },
        ...(!cursor.since
          ? { ...narrow, ...open }
          : cursor.priorities
            ? updated
            : { or: [updated, open] }),
      };
      const { data, response } = await gql(
        'ListIssues',
        LIST_ISSUES,
        { teamKey: config.teamKey, projectId: config.projectId, filter, after: cursor.after },
        listSchema,
      );
      if (!data.teams.nodes.length) throw new Error(`Linear team ${config.teamKey} was not found`);
      const date = new Date(response.headers.get('date') ?? Date.now());
      const passStart =
        cursor.after === null
          ? (Number.isNaN(date.getTime()) ? new Date() : date).toISOString()
          : cursor.passStart;
      const unchanged = (issue: Issue) =>
        !!cursor.since &&
        !cursor.priorities &&
        Date.parse(issue.updatedAt) < Date.parse(cursor.since);
      const tasks = data.issues.nodes.map((issue) => ({
        ...toTask(issue),
        ...(!matches(issue) && { updateOnly: true }),
        ...(unchanged(issue) && { updateOnly: true, priorityOnly: true }),
      }));
      const { hasNextPage, endCursor } = data.issues.pageInfo;
      // Pages follow `createdAt`, which never changes; the next pass re-reads anything updated
      // since this one started, so an issue edited mid-pass is not lost.
      if (hasNextPage && endCursor)
        return {
          tasks,
          cursor: JSON.stringify({ ...cursor, after: endCursor, passStart }),
          done: false,
        };
      const since = new Date(Date.parse(passStart ?? new Date().toISOString()) - SINCE_OVERLAP_MS);
      const next: Cursor = {
        since: since.toISOString(),
        after: null,
        passStart: null,
        priorities: true,
      };
      return { tasks, cursor: JSON.stringify(next), done: true };
    },
    // A filter instead of `issue(id:)`: an empty list needs no guessing at the not-found error code.
    async get(externalId) {
      const { data } = await gql(
        'GetIssue',
        GET_ISSUE,
        { id: externalId },
        z.object({ issues: nodes(issueSchema) }),
      );
      const [issue] = data.issues.nodes;
      return issue ? toTask(issue) : null;
    },
    async updateStatus(externalId, status) {
      const { data } = await gql(
        'IssueStates',
        ISSUE_STATES,
        { id: externalId },
        issueStatesSchema,
      );
      const [issue] = data.issues.nodes;
      if (!issue) throw new Error(`Linear issue ${externalId} was not found`);
      // Already mapped: also keeps a canceled issue canceled when the board says done.
      if (statusOf(issue.state, names) === status) return;
      const states = issue.team.states.nodes;
      const name = names[status];
      let target: State | undefined;
      if (name) {
        target = states.find((x) => x.name === name);
        if (!target) throw new Error(`Linear team ${config.teamKey} has no state "${name}"`);
      } else {
        const types = TARGET_TYPES[status];
        // Keeps an unnamed "In Review" from being moved to the first started state.
        if (types.includes(issue.state.type)) return;
        for (const type of types) {
          target = states.filter((x) => x.type === type).sort((a, b) => a.position - b.position)[0];
          if (target) break;
        }
        if (!target)
          throw new Error(`Linear team ${config.teamKey} has no ${types.join(' or ')} state`);
      }
      const reply = await gql(
        'UpdateIssueState',
        UPDATE_STATE,
        { id: externalId, stateId: target.id },
        z.object({ issueUpdate: success }),
      );
      if (!reply.data.issueUpdate.success)
        throw new Error(`Linear did not update the state of ${externalId}`);
    },
    // #94: title, description and labels in one issueUpdate; a missing label is created in the
    // issue's team. Filter labels are never removed.
    async updateFields(externalId, fields) {
      const input: Record<string, unknown> = {
        ...(fields.title !== undefined && { title: fields.title }),
        ...(fields.description !== undefined && { description: fields.description }),
      };
      if (fields.addLabels.length || fields.removeLabels.length) {
        const { data } = await gql(
          'IssueLabels',
          ISSUE_LABELS,
          { id: externalId },
          issueLabelsSchema,
        );
        const [issue] = data.issues.nodes;
        if (!issue) throw new Error(`Linear issue ${externalId} was not found`);
        const names = applyLabelChange(
          issue.labels.nodes.map((x) => x.name),
          fields,
          config.labels,
        );
        if (names) {
          const known = [
            ...issue.labels.nodes,
            ...issue.team.labels.nodes,
            ...data.issueLabels.nodes,
          ];
          const labelIds: string[] = [];
          for (const name of names) {
            const found = known.find((x) => x.name.toLowerCase() === name.toLowerCase());
            if (found) {
              labelIds.push(found.id);
              continue;
            }
            const created = await gql(
              'CreateLabel',
              CREATE_LABEL,
              { input: { name, teamId: issue.team.id } },
              z.object({
                issueLabelCreate: success.extend({ issueLabel: z.object({ id: z.string() }) }),
              }),
            );
            labelIds.push(created.data.issueLabelCreate.issueLabel.id);
          }
          input.labelIds = [...new Set(labelIds)];
        }
      }
      if (!Object.keys(input).length) return;
      const reply = await gql(
        'UpdateIssue',
        UPDATE_ISSUE,
        { id: externalId, input },
        z.object({ issueUpdate: success }),
      );
      if (!reply.data.issueUpdate.success) throw new Error(`Linear did not update ${externalId}`);
    },
    comment,
    link,
    listComments,
  };
}
