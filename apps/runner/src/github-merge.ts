import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  CHECKS_PENDING,
  githubRemote,
  type MergeCommand,
  type RevertCheckItem,
} from '@crewfloor/shared';
import { githubCall } from './github.js';
import { parseReply } from './tracker-http.js';

const run = promisify(execFile);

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
const mergedSchema = z.object({ sha: z.string() }).passthrough();

const GOOD = new Set(['success', 'neutral', 'skipped']);

/**
 * Why the checks on `sha` block a merge: `bad` = completed and not green (or a failed combined
 * status), `pending` = still queued or running (or a pending combined status), `missing` = a
 * required check that never ran. All empty when all passed (or none exist and none are required).
 */
async function failingChecks(
  call: ReturnType<typeof githubCall>,
  repo: string,
  sha: string,
  required: string[],
) {
  const runs = parseReply(
    'GitHub',
    checkRunsSchema,
    (await call('GET', `/repos/${repo}/commits/${sha}/check-runs?per_page=100`)).json,
    'check runs',
  );
  // shortcut: first 100 check runs and check runs only (not commit-status contexts); page or widen if a required check is ever missed.
  const ran = new Set(runs.check_runs.map((x) => x.name));
  const missing = required.filter((n) => !ran.has(n));
  const pending = runs.check_runs.filter((x) => x.status !== 'completed').map((x) => x.name);
  const bad = runs.check_runs
    .filter((x) => x.status === 'completed' && !GOOD.has(x.conclusion ?? ''))
    .map((x) => x.name);
  const combined = parseReply(
    'GitHub',
    combinedSchema,
    (await call('GET', `/repos/${repo}/commits/${sha}/status`)).json,
    'commit status',
  );
  // `pending` with no statuses is GitHub's answer for a commit that has none.
  if (combined.total_count > 0 && combined.state === 'pending') pending.push('commit status');
  else if (combined.total_count > 0 && combined.state !== 'success') bad.push('commit status');
  return { missing, bad, pending };
}

/** The commit the reviewer had checked out; null when the folder is gone or not a Git folder. */
async function reviewedHead(worktree: string | null) {
  if (!worktree) return null;
  try {
    return (await run('git', ['-C', worktree, 'rev-parse', 'HEAD'])).stdout.trim() || null;
  } catch {
    return null;
  }
}

/**
 * #69: a pull request found by its link must be in the project's own repository: the worktree's
 * `origin`. Throws a one-line reason otherwise; nothing has been asked of GitHub yet.
 */
async function assertProjectRemote(worktree: string | null, owner: string, repo: string) {
  let url = '';
  try {
    if (worktree) url = (await run('git', ['-C', worktree, 'remote', 'get-url', 'origin'])).stdout;
  } catch {
    url = '';
  }
  const origin = githubRemote(url);
  if (!origin) throw new Error('The project has no GitHub origin remote; the merge needs one');
  if (origin !== `${owner}/${repo}`.toLowerCase())
    throw new Error(
      `The pull request is in ${owner}/${repo}, but this project's origin is ${origin}`,
    );
}

/**
 * Merges one pull request with the host token. Safe to repeat: an already merged pull request
 * returns its merge commit. Refuses (throws a one-line reason) when the head is not the reviewed
 * one, when a check is not green, or when GitHub's own `sha` guard sees the head move meanwhile.
 */
export async function mergePullRequest(
  command: MergeCommand,
  token: string | undefined,
  request: typeof fetch = fetch,
) {
  if (command.checkRemote) await assertProjectRemote(command.worktree, command.owner, command.repo);
  if (!token) throw new Error('GitHub token is missing on this host');
  const repo = `${command.owner}/${command.repo}`;
  const call = githubCall(token, repo, request);
  const pullPath = `/repos/${repo}/pulls/${command.number}`;
  const pull = parseReply('GitHub', pullSchema, (await call('GET', pullPath)).json, 'pull request');
  if (pull.merged) return pull.merge_commit_sha ?? pull.head.sha;
  if (pull.state === 'closed')
    throw new Error(`Pull request #${command.number} is closed without a merge`);
  if (!command.trustHead) {
    const reviewed = await reviewedHead(command.worktree);
    if (!reviewed)
      throw new Error(
        'The reviewed commit is unknown (no review folder); approve the merge to continue',
      );
    if (reviewed !== pull.head.sha)
      throw new Error(
        `The pull request head ${pull.head.sha.slice(0, 7)} is not the reviewed commit ${reviewed.slice(0, 7)}; approve the merge to continue`,
      );
  }
  const checks = await failingChecks(call, repo, pull.head.sha, command.requiredChecks);
  if (checks.bad.length)
    throw new Error(`Required checks are not green: ${checks.bad.slice(0, 5).join(', ')}`);
  // #66: nothing red, only checks still running or not started yet: the API asks again later.
  if (command.waitForChecks && (checks.pending.length || checks.missing.length)) {
    const names = [...checks.pending, ...checks.missing.map((n) => `${n} (not started)`)];
    throw new Error(`${CHECKS_PENDING}${names.slice(0, 5).join(', ')}`);
  }
  if (checks.missing.length)
    throw new Error(
      checks.missing
        .slice(0, 5)
        .map((n) => `Check ${n} has not run`)
        .join('; '),
    );
  if (checks.pending.length)
    throw new Error(`Required checks are not green: ${checks.pending.slice(0, 5).join(', ')}`);
  try {
    const { json } = await call('PUT', `${pullPath}/merge`, {
      merge_method: command.method,
      sha: pull.head.sha,
    });
    return parseReply('GitHub', mergedSchema, json, 'merge result').sha;
  } catch (e) {
    if (e instanceof Error && / 409 /.test(e.message))
      throw new Error('The pull request head moved while merging; approve the merge to try again', {
        cause: e,
      });
    throw e;
  }
}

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

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The merged same-repo pull request that reverted pull request `number`, or null. A revert is a
 * cross-reference from a merged pull request titled `Revert…` or whose body says `Reverts [o/r]#n`
 * (GitHub's Revert button writes both). Earliest merge wins when there are several.
 */
export async function findRevert(
  item: RevertCheckItem,
  token: string | undefined,
  request: typeof fetch = fetch,
) {
  if (!token) throw new Error('GitHub token is missing on this host');
  const repo = `${item.owner}/${item.repo}`;
  const call = githubCall(token, repo, request);
  // shortcut: first 100 timeline events only, page if a merged PR ever has more.
  const path = `/repos/${repo}/issues/${item.number}/timeline?per_page=100`;
  const events = parseReply('GitHub', timelineSchema, (await call('GET', path)).json, 'timeline');
  const prefix = `https://github.com/${repo}/pull/`.toLowerCase();
  const body = new RegExp(`\\breverts\\s+(${escape(repo)})?#${item.number}\\b`, 'i');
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
}
