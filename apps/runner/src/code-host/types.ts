import type { CodeHostKind, FeedbackRequest, MergeCommand } from '@crewfloor/shared';
import type { FeedbackResult } from './github-feedback.js';

/** A pull/merge request as the merge gate needs it. */
export type ChangeRequest = {
  state: 'open' | 'closed';
  merged: boolean;
  mergeSha: string | null;
  headSha: string;
};

/**
 * Why the checks on a commit block a merge: `bad` = finished and not green, `pending` = queued or
 * running, `missing` = a required check that never ran. All empty when the commit may merge.
 */
export type CheckSummary = { missing: string[]; bad: string[]; pending: string[] };

/** #279: a change request to open. */
export type NewChange = { branch: string; base: string; title: string; body: string };

/** The adapter's merge call saw the head move after the gate read it (GitHub 409). */
export class HeadMovedError extends Error {}

/**
 * #74: one repository on one code host, as the runner's merge gate and revert check use it. The
 * gate's safety rules live in `merge-gate.ts`; an adapter only talks to its host.
 */
export interface CodeHost {
  kind: CodeHostKind;
  /** The merge methods the host's API can do; the gate refuses others before reading anything. */
  methods: readonly MergeCommand['method'][];
  /** The merge call refuses a head other than the one given (GitHub, GitLab); Bitbucket's cannot. */
  shaGuard: boolean;
  pull(number: number): Promise<ChangeRequest>;
  checks(sha: string, required: string[]): Promise<CheckSummary>;
  /** Merges `number` only if its head is still `sha`; returns the merge commit. */
  merge(number: number, method: MergeCommand['method'], sha: string): Promise<string>;
  /** #276: posts one plain comment on the change request. */
  comment(number: number, body: string): Promise<void>;
  /** #279: the branch a new change request goes into. */
  defaultBranch(): Promise<string>;
  /** #279: the open change request from `branch` of this same repository, or null. */
  openFrom(branch: string): Promise<number | null>;
  /** #279: opens a change request from `branch` into `base`; returns its number. */
  open(change: NewChange): Promise<number>;
  /** The link of the merged change request that reverted `number`, or null. */
  findRevert(number: number): Promise<string | null>;
  /**
   * #178: what an agent can fix before the merge. Absent on hosts that cannot tell yet: their
   * merge step stops with a card, as without a way back.
   */
  work?: {
    /** Whether the head conflicts with its base branch; waits while the host is working it out. */
    conflict(number: number): Promise<boolean>;
    feedback(number: number, sha: string, ask: FeedbackRequest): Promise<FeedbackResult>;
  };
}
