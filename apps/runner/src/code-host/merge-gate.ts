import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  CHECKS_PENDING,
  CODE_HOST_LABEL,
  gitlabBase,
  remoteRepo,
  type CommentCommand,
  type MergeCommand,
  type RevertCheckItem,
} from '@crewfloor/shared';
import { codeHostFor } from './resolve.js';
import { HeadMovedError, type CheckSummary } from './types.js';
import { NeedsWorkError, pullWork, sentBackWork } from './pull-work.js';

const run = promisify(execFile);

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
 * #76: Bitbucket names a commit by a 12-character prefix; any other host by the full hash. A
 * prefix shorter than 12 never counts as the same commit.
 */
const sameCommit = (head: string, full: string) =>
  head === full || (head.length >= 12 && full.startsWith(head));

/** Refuses unless the head is the commit the reviewer had checked out. */
async function assertReviewed(worktree: string | null, head: string) {
  const reviewed = await reviewedHead(worktree);
  if (!reviewed)
    throw new Error(
      'The reviewed commit is unknown (no review folder); approve the merge to continue',
    );
  if (!sameCommit(head, reviewed))
    throw new Error(
      `The pull request head ${head.slice(0, 7)} is not the reviewed commit ${reviewed.slice(0, 7)}; approve the merge to continue`,
    );
}

/**
 * #69: a change request found by its link must be in the project's own repository: the
 * worktree's `origin`, same host and path. Throws a one-line reason before any host request.
 */
async function assertProjectRemote(
  worktree: string | null,
  command: Pick<MergeCommand, 'host' | 'baseUrl' | 'owner' | 'repo'>,
) {
  let url = '';
  try {
    if (worktree) url = (await run('git', ['-C', worktree, 'remote', 'get-url', 'origin'])).stdout;
  } catch {
    url = '';
  }
  const origin = remoteRepo(url, command.baseUrl ? [command.baseUrl] : []);
  const label = CODE_HOST_LABEL[command.host];
  if (!origin || origin.host !== command.host)
    throw new Error(`The project has no ${label} origin remote; the merge needs one`);
  const base = 'baseUrl' in origin ? origin.baseUrl : null;
  if (command.host === 'gitlab' && base !== gitlabBase(command.baseUrl))
    throw new Error(
      `The merge request is on ${command.baseUrl}, but this project's origin is on ${base}`,
    );
  const target = `${command.owner}/${command.repo}`;
  if (origin.path !== target.toLowerCase())
    throw new Error(
      `The pull request is in ${target}, but this project's origin is ${origin.path}`,
    );
}

/** Refuses (throws) unless every check on `sha` passed; #66 pending → `CHECKS_PENDING`. */
function assertChecks(checks: CheckSummary, command: MergeCommand) {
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
}

/**
 * Merges one pull/merge request through its host's adapter (#74). Safe to repeat: an already
 * merged one returns its merge commit. Refuses (throws a one-line reason) when the head is not
 * the reviewed one, when a check is not green, or when the host sees the head move meanwhile.
 * #178: a pull request that needs work throws `NeedsWorkError` when the step has a way back.
 */
export async function mergePullRequest(
  command: MergeCommand,
  token: string | undefined,
  request: typeof fetch = fetch,
  logsToken?: () => Promise<string | undefined>,
) {
  if (command.checkRemote) await assertProjectRemote(command.worktree, command);
  const host = codeHostFor(command, token, request, logsToken);
  if (!host.methods.includes(command.method))
    throw new Error(
      `${CODE_HOST_LABEL[host.kind]} cannot ${command.method} through its API; pick ${host.methods.join(' or ')} for this project (or set fast-forward merges on the host)`,
    );
  const pull = await host.pull(command.number);
  if (pull.merged) return pull.mergeSha ?? pull.headSha;
  if (pull.state === 'closed')
    throw new Error(`Pull request #${command.number} is closed without a merge`);
  if (!command.trustHead) await assertReviewed(command.worktree, pull.headSha);
  const checks = await host.checks(pull.headSha, command.requiredChecks);
  // #178: with a way back, everything an agent can fix is collected at once and goes there.
  const work = await pullWork(host, command, pull.headSha, checks);
  if (work) throw new NeedsWorkError(work);
  assertChecks(checks, command);
  // #76: a host whose merge call takes no head hash: read the head once more right before it.
  if (!host.shaGuard && (await host.pull(command.number)).headSha !== pull.headSha)
    throw new Error('The pull request head moved while merging; approve the merge to try again');
  try {
    return await host.merge(command.number, command.method, pull.headSha);
  } catch (e) {
    if (e instanceof HeadMovedError)
      throw new Error('The pull request head moved while merging; approve the merge to try again', {
        cause: e,
      });
    throw e;
  }
}

/** #178: what goes back with a pull request a person sent back; reads only, never merges. */
export const collectSentBack = (
  command: MergeCommand,
  token: () => Promise<string | undefined>,
  request: typeof fetch = fetch,
  logsToken?: () => Promise<string | undefined>,
) =>
  sentBackWork(async () => {
    // Comments of another repository's pull request must never reach the agent.
    if (command.checkRemote) await assertProjectRemote(command.worktree, command);
    return codeHostFor(command, await token(), request, logsToken);
  }, command);

/** #276: posts a review's result, on a change request of the project's own repository only. */
export async function postComment(
  command: CommentCommand,
  token: () => Promise<string | undefined>,
  request: typeof fetch = fetch,
) {
  if (command.checkRemote) await assertProjectRemote(command.worktree, command);
  await codeHostFor(command, await token(), request).comment(command.number, command.body);
}

/** The merged change request that reverted this merge (#174), through its host's adapter. */
export async function findRevert(
  item: RevertCheckItem,
  token: string | undefined,
  request: typeof fetch = fetch,
) {
  return codeHostFor(item, token, request).findRevert(item.number);
}
