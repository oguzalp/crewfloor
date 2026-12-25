import {
  feedbackSummary,
  needsWork,
  type MergeCommand,
  type MergeFeedback,
} from '@crewfloor/shared';
import type { CheckSummary, CodeHost } from './types.js';

/** #178: the pull request itself stops the merge, and an agent can fix it. */
export class NeedsWorkError extends Error {
  constructor(readonly feedback: MergeFeedback) {
    super(`The pull request needs work: ${feedbackSummary(feedback)}`);
  }
}

/**
 * What an agent has to fix before this pull request can merge, or null when it may go on. Checks
 * that still run are waited for first, so one round carries everything; a conflict does not wait,
 * because GitHub starts no pull request checks while there is one. Throws when review comments
 * cannot be read and nothing else is wrong: merging over an unread comment is not safe, and
 * there is nothing to send back.
 */
export async function pullWork(
  host: CodeHost,
  command: MergeCommand,
  sha: string,
  checks: CheckSummary,
): Promise<MergeFeedback | null> {
  if (!command.feedback || !host.work) return null;
  const conflict = await host.work.conflict(command.number);
  if (!conflict && !checks.bad.length && (checks.pending.length || checks.missing.length))
    return null;
  const { blind, ...found } = await host.work.feedback(command.number, sha, command.feedback);
  const feedback = { ...found, conflict, sentBack: false };
  if (needsWork(feedback)) return feedback;
  if (blind) throw new Error(`Could not read ${feedback.missing.join('; ')}`);
  return null;
}

/**
 * #178: a person sent the pull request back: whatever can be read goes along. It never fails; what
 * could not be read is named instead, so the round starts either way.
 */
export async function sentBackWork(
  open: () => Promise<CodeHost>,
  command: MergeCommand,
): Promise<MergeFeedback> {
  const empty = { url: null, checks: [], comments: [], omitted: 0, conflict: false };
  try {
    const host = await open();
    if (!host.work) return { ...empty, missing: [], sentBack: true };
    const { headSha } = await host.pull(command.number);
    const conflict = await host.work.conflict(command.number);
    const { blind: _, ...found } = await host.work.feedback(
      command.number,
      headSha,
      command.feedback ?? { bots: [], seen: [] },
    );
    return { ...found, conflict, sentBack: true };
  } catch (e) {
    const why = (e instanceof Error ? e.message : String(e)).slice(0, 400);
    return { ...empty, missing: [`the pull request (${why})`], sentBack: true };
  }
}
