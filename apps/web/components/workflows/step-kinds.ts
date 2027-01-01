import type { WorkflowStep } from '@crewfloor/shared';
import { Bot, GitBranch, GitMerge, GitPullRequestArrow, Split, Users } from 'lucide-react';

/** How each step kind is drawn and named on the diagram (#129, #139). */
export const KIND_ICON = {
  agent: Bot,
  role: Users,
  open_pr: GitPullRequestArrow,
  merge_gate: GitMerge,
  branch: GitBranch,
  parallel: Split,
} as const;
export const KIND_LABEL: Record<string, string> = {
  agent: 'Agent',
  role: 'Role',
  open_pr: 'Open pull request',
  merge_gate: 'Merge gate',
  branch: 'Branch',
  parallel: 'Parallel',
};

/** What a step without an agent of its own does, next to its kind. */
export const KIND_NOTE: Partial<Record<WorkflowStep['targetKind'], string>> = {
  open_pr:
    'Pushes the branch of the steps before it and opens its pull request, or updates the one that is open. The steps before it only commit.',
  merge_gate: "Merges the previous step's pull request under the project's merge policy.",
  branch: 'Goes to the next step by whether the task has a label, without starting a run.',
  parallel: 'Starts every branch at once and joins their reports before the next step.',
};
