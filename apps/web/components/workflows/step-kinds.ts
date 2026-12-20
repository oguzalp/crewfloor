import { Bot, GitBranch, GitMerge, Split, Users } from 'lucide-react';

/** How each step kind is drawn and named on the diagram (#129, #139). */
export const KIND_ICON = {
  agent: Bot,
  role: Users,
  merge_gate: GitMerge,
  branch: GitBranch,
  parallel: Split,
} as const;
export const KIND_LABEL: Record<string, string> = {
  agent: 'Agent',
  role: 'Role',
  merge_gate: 'Merge gate',
  branch: 'Branch',
  parallel: 'Parallel',
};
