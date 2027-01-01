import { z } from 'zod';
import { parseReply, safeJson, send } from '../tracker-http.js';
import { HeadMovedError, type CodeHost } from './types.js';

const mrSchema = z
  .object({
    iid: z.number(),
    title: z.string(),
    state: z.enum(['opened', 'closed', 'locked', 'merged']),
    sha: z.string(),
    source_branch: z.string(),
    merge_commit_sha: z.string().nullable().optional(),
    squash_commit_sha: z.string().nullable().optional(),
    merged_at: z.string().nullable().optional(),
  })
  .passthrough();
const projectSchema = z.object({ default_branch: z.string() }).passthrough();
const openedSchema = z
  .object({ iid: z.number(), source_project_id: z.number(), target_project_id: z.number() })
  .passthrough();
const statusesSchema = z.array(
  z
    .object({ name: z.string(), status: z.string(), allow_failure: z.boolean().optional() })
    .passthrough(),
);
const mergedListSchema = z.array(
  mrSchema.extend({ description: z.string().nullable().optional(), web_url: z.string() }),
);

// Job and commit status states (docs.gitlab.com/api/commits, /api/jobs).
const PASSED = new Set(['success', 'skipped', 'manual']);
const BAD = new Set(['failed', 'canceled', 'canceling']);

/** A pasted access token has its own header; an OAuth sign-in's secret starts with `Bearer` (#77). */
export const gitlabAuth = (token: string): Record<string, string> =>
  token.startsWith('Bearer ') ? { Authorization: token } : { 'PRIVATE-TOKEN': token };

/** One GitLab REST v4 call; the token goes only to `base`, and redirects are not followed. */
function gitlabCall(base: string, token: string, request: typeof fetch) {
  return async function call(method: string, path: string, body?: unknown) {
    const label = `${method} ${path.split('?')[0]}`;
    const response = await send(
      'GitLab',
      request,
      `${base}/api/v4${path}`,
      {
        method,
        redirect: 'manual',
        headers: {
          ...gitlabAuth(token),
          Accept: 'application/json',
          'User-Agent': 'crewfloor',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      label,
    );
    const text = await response.text().catch(() => '');
    const json = safeJson(text);
    if (!response.ok) {
      const parsed = z.object({ message: z.unknown() }).safeParse(json).data?.message;
      const message = typeof parsed === 'string' ? parsed : JSON.stringify(parsed ?? text);
      throw new Error(`GitLab ${response.status} for ${label}: ${message.slice(0, 200)}`);
    }
    if (json === undefined) throw new Error(`GitLab sent invalid JSON for ${label}`);
    return { status: response.status, json };
  };
}

/** #75: GitLab (gitlab.com or self-managed at `base`) behind the code host interface. */
export function gitlabHost(
  base: string,
  owner: string,
  name: string,
  token: string,
  request: typeof fetch = fetch,
): CodeHost {
  const call = gitlabCall(base, token, request);
  const project = `/projects/${encodeURIComponent(`${owner}/${name}`)}`;
  const mr = async (number: number) =>
    parseReply(
      'GitLab',
      mrSchema,
      (await call('GET', `${project}/merge_requests/${number}`)).json,
      'merge request',
    );
  let branch: string | null = null;
  return {
    kind: 'gitlab',
    // GitLab's own project setting decides fast-forward; its API merges or squashes (D3).
    methods: ['squash', 'merge'],
    shaGuard: true,
    async pull(number) {
      const m = await mr(number);
      branch = m.source_branch;
      return {
        state: m.state === 'opened' ? 'open' : 'closed',
        merged: m.state === 'merged',
        mergeSha: m.merge_commit_sha ?? m.squash_commit_sha ?? null,
        headSha: m.sha,
      };
    },
    async checks(sha, required) {
      // Latest status per job and external check on this commit of the merge request's branch.
      const ref = branch ? `&ref=${encodeURIComponent(branch)}` : '';
      // shortcut: first 100 statuses only; page if a pipeline ever has more jobs.
      const path = `${project}/repository/commits/${sha}/statuses?per_page=100${ref}`;
      const statuses = parseReply(
        'GitLab',
        statusesSchema,
        (await call('GET', path)).json,
        'statuses',
      );
      const ran = new Set(statuses.map((x) => x.name));
      const passed = (x: (typeof statuses)[number]) =>
        PASSED.has(x.status) || (x.status === 'failed' && x.allow_failure === true);
      return {
        missing: required.filter((n) => !ran.has(n)),
        bad: statuses.filter((x) => !passed(x) && BAD.has(x.status)).map((x) => x.name),
        pending: statuses.filter((x) => !passed(x) && !BAD.has(x.status)).map((x) => x.name),
      };
    },
    async merge(number, method, sha) {
      try {
        const { json } = await call('PUT', `${project}/merge_requests/${number}/merge`, {
          sha,
          squash: method === 'squash',
        });
        const m = parseReply('GitLab', mrSchema, json, 'merge result');
        return m.merge_commit_sha ?? m.squash_commit_sha ?? m.sha;
      } catch (e) {
        if (e instanceof Error && / 409 /.test(e.message))
          throw new HeadMovedError(e.message, { cause: e });
        if (e instanceof Error && / (405|406|422) /.test(e.message))
          throw new Error(
            `GitLab cannot merge !${number} yet (approvals, open threads, conflicts or draft): ${e.message.replace(/^GitLab \d+ for [^:]+: /, '')}`,
            { cause: e },
          );
        throw e;
      }
    },
    async comment(number, body) {
      await call('POST', `${project}/merge_requests/${number}/notes`, { body });
    },
    async defaultBranch() {
      const { json } = await call('GET', project);
      return parseReply('GitLab', projectSchema, json, 'project').default_branch;
    },
    async openFrom(branch) {
      const query = `state=opened&source_branch=${encodeURIComponent(branch)}`;
      const { json } = await call('GET', `${project}/merge_requests?${query}`);
      const found = parseReply('GitLab', z.array(openedSchema), json, 'merge requests');
      // A fork's branch can have the same name.
      return found.find((m) => m.source_project_id === m.target_project_id)?.iid ?? null;
    },
    async open({ branch, base, title, body }) {
      const change = { source_branch: branch, target_branch: base, title, description: body };
      const { json } = await call('POST', `${project}/merge_requests`, change);
      return parseReply('GitLab', openedSchema, json, 'new merge request').iid;
    },
    /**
     * A revert is a merged merge request of the same project, merged after this one, titled
     * `Revert "<title>"` (GitLab's Revert button) or saying `reverts merge request !n`.
     */
    async findRevert(number) {
      const original = await mr(number);
      if (!original.merged_at) return null;
      // shortcut: 100 newest merged MRs updated since the merge; page if a project merges more than that between checks.
      const since = encodeURIComponent(original.merged_at);
      const path = `${project}/merge_requests?state=merged&updated_after=${since}&order_by=updated_at&per_page=100`;
      const merged = parseReply(
        'GitLab',
        mergedListSchema,
        (await call('GET', path)).json,
        'merge requests',
      );
      const title = `Revert "${original.title}"`;
      const body = new RegExp(`\\breverts merge request !${number}\\b`, 'i');
      const reverts = merged
        .filter(
          (m) =>
            m.iid !== number &&
            !!m.merged_at &&
            m.merged_at > original.merged_at! &&
            (m.title === title || body.test(m.description ?? '')),
        )
        .sort((a, b) => a.merged_at!.localeCompare(b.merged_at!));
      return reverts[0]?.web_url ?? null;
    },
  };
}
