import { z } from 'zod';
import { githubCall } from '../github.js';
import { GOOD, githubFeedback } from './github-feedback.js';
import { parseReply } from '../tracker-http.js';
import { HeadMovedError, type CodeHost } from './types.js';

const pullSchema = z
  .object({
    state: z.enum(['open', 'closed']),
    merged: z.boolean(),
    merge_commit_sha: z.string().nullable().optional(),
    head: z.object({ sha: z.string() }).passthrough(),
  })
  .passthrough();
const checkRunsSchema = z.object({
  check_runs: z.array(
    z.object({ name: z.string(), status: z.string(), conclusion: z.string().nullable() }),
  ),
});
const combinedSchema = z.object({
  state: z.enum(['success', 'pending', 'failure', 'error']),
  total_count: z.number(),
});
const repoSchema = z.object({ default_branch: z.string() }).passthrough();
const numberSchema = z.object({ number: z.number() }).passthrough();
const mergedSchema = z.object({ sha: z.string() }).passthrough();
const timelineSchema = z.array(
  z
    .object({
      event: z.string().optional(),
      source: z
        .object({
          issue: z
            .object({
              html_url: z.string(),
              title: z.string(),
              body: z.string().nullable().optional(),
              pull_request: z
                .object({ merged_at: z.string().nullable().optional() })
                .passthrough()
                .optional(),
            })
            .passthrough()
            .optional(),
        })
        .passthrough()
        .optional(),
    })
    .passthrough(),
);

const conflictSchema = z.object({ mergeable: z.boolean().nullable().optional() }).passthrough();
const CONFLICT_TRIES = 5;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** #74: GitHub behind the code host interface (the #49 / #66 / #174 calls, unchanged). */
export function githubHost(
  owner: string,
  name: string,
  token: string,
  request: typeof fetch = fetch,
  options: { logsToken?: () => Promise<string | undefined>; pollMs?: number } = {},
): CodeHost {
  const repo = `${owner}/${name}`;
  const call = githubCall(token, repo, request);
  const get = async <S extends z.ZodTypeAny>(
    path: string,
    schema: S,
    what: string,
  ): Promise<z.infer<S>> => parseReply('GitHub', schema, (await call('GET', path)).json, what);
  return {
    kind: 'github',
    methods: ['squash', 'merge', 'rebase'],
    shaGuard: true,
    async pull(number) {
      const pull = await get(`/repos/${repo}/pulls/${number}`, pullSchema, 'pull request');
      return {
        state: pull.state,
        merged: pull.merged,
        mergeSha: pull.merge_commit_sha ?? null,
        headSha: pull.head.sha,
      };
    },
    async checks(sha, required) {
      // shortcut: first 100 check runs and check runs only (not commit-status contexts); page or widen if a required check is ever missed.
      const runs = await get(
        `/repos/${repo}/commits/${sha}/check-runs?per_page=100`,
        checkRunsSchema,
        'check runs',
      );
      const ran = new Set(runs.check_runs.map((x) => x.name));
      const missing = required.filter((n) => !ran.has(n));
      const pending = runs.check_runs.filter((x) => x.status !== 'completed').map((x) => x.name);
      const bad = runs.check_runs
        .filter((x) => x.status === 'completed' && !GOOD.has(x.conclusion ?? ''))
        .map((x) => x.name);
      const combined = await get(
        `/repos/${repo}/commits/${sha}/status`,
        combinedSchema,
        'commit status',
      );
      // `pending` with no statuses is GitHub's answer for a commit that has none.
      if (combined.total_count > 0 && combined.state === 'pending') pending.push('commit status');
      else if (combined.total_count > 0 && combined.state !== 'success') bad.push('commit status');
      return { missing, bad, pending };
    },
    async merge(number, method, sha) {
      try {
        const { json } = await call('PUT', `/repos/${repo}/pulls/${number}/merge`, {
          merge_method: method,
          sha,
        });
        return parseReply('GitHub', mergedSchema, json, 'merge result').sha;
      } catch (e) {
        if (e instanceof Error && / 409 /.test(e.message))
          throw new HeadMovedError(e.message, { cause: e });
        throw e;
      }
    },
    async comment(number, body) {
      await call('POST', `/repos/${repo}/issues/${number}/comments`, { body });
    },
    async defaultBranch() {
      return (await get(`/repos/${repo}`, repoSchema, 'repository')).default_branch;
    },
    async openFrom(branch) {
      const head = encodeURIComponent(`${owner}:${branch}`);
      const path = `/repos/${repo}/pulls?state=open&head=${head}`;
      return (await get(path, z.array(numberSchema), 'pull requests'))[0]?.number ?? null;
    },
    async open({ branch, base, title, body }) {
      const change = { title, body, head: branch, base };
      const { json } = await call('POST', `/repos/${repo}/pulls`, change);
      return parseReply('GitHub', numberSchema, json, 'new pull request').number;
    },
    /**
     * A revert is a cross-reference from a merged same-repo pull request titled `Revert…` or whose
     * body says `Reverts [o/r]#n` (GitHub's Revert button writes both). Earliest merge wins.
     */
    async findRevert(number) {
      // shortcut: first 100 timeline events only, page if a merged PR ever has more.
      const path = `/repos/${repo}/issues/${number}/timeline?per_page=100`;
      const events = await get(path, timelineSchema, 'timeline');
      const prefix = `https://github.com/${repo}/pull/`.toLowerCase();
      const body = new RegExp(`\\breverts\\s+(${escape(repo)})?#${number}\\b`, 'i');
      const reverts = events
        .filter((e) => e.event === 'cross-referenced')
        .map((e) => e.source?.issue)
        .filter(
          (i) =>
            !!i?.pull_request?.merged_at &&
            i.html_url.toLowerCase().startsWith(prefix) &&
            (/^revert\b/i.test(i.title) || body.test(i.body ?? '')),
        )
        .sort((a, b) => a!.pull_request!.merged_at!.localeCompare(b!.pull_request!.merged_at!));
      return reverts[0]?.html_url ?? null;
    },
    work: {
      // GitHub works out `mergeable` after a push and answers null until it knows.
      async conflict(number) {
        for (let i = 0; i < CONFLICT_TRIES; i++) {
          if (i) await new Promise((done) => setTimeout(done, options.pollMs ?? 2000));
          const path = `/repos/${repo}/pulls/${number}`;
          const { mergeable } = await get(path, conflictSchema, 'pull request');
          if (typeof mergeable === 'boolean') return !mergeable;
        }
        // Still unknown: GitHub's merge call refuses a conflict itself.
        return false;
      },
      feedback: githubFeedback(owner, name, token, request, options.logsToken),
    },
  };
}
