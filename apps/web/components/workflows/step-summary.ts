import type { Target, Transition } from '@crewfloor/shared';
import type { StepRow } from './workflow-form';

type Row = Record<string, any>;

/** Who or what runs a step, in a few words: the card's chain and the diagram (#129) share it. */
export function stepSubtitle(
  step: Pick<StepRow, 'targetKind' | 'target' | 'transition' | 'branches'>,
  agents: Row[],
  project?: Row,
) {
  if (step.targetKind === 'open_pr') return 'by Crewfloor, no agent';
  if (step.targetKind === 'merge_gate') return mergeSummary(project);
  if (step.targetKind === 'branch') return `Label: ${step.transition.on_label?.label ?? ''}`;
  if (step.targetKind === 'parallel')
    return (step.branches ?? []).map((b) => b.name).join(' ‖ ') || 'parallel';
  if (step.targetKind === 'role') return step.target;
  return agents.find((a) => a.id === step.target)?.name ?? 'agent';
}

const mergeSummary = (project?: Row) =>
  project
    ? `${project.mergePolicy === 'human' ? 'asks first' : 'auto after review'} · ${project.mergeMethod}`
    : 'merge';

/** #129: the small markers on a diagram node. */
export function stepBadges(step: Pick<StepRow, 'approvalBefore' | 'transition'>) {
  const t: Transition = step.transition;
  return [
    ...(step.approvalBefore ? ['Approval first'] : []),
    ...(t.require_tests ? ['Tests gate'] : []),
    ...(t.review_if?.length ? ['Review if reported'] : []),
  ];
}

/** #139: the live state of each branch of the current parallel step, as node badges. */
export const branchBadges = (
  branches: { branch: string; status: string; outcome: string | null }[],
) => branches.map((b) => `${b.branch}: ${b.outcome ?? b.status}`);

/** The diagram's badges: the step's markers, plus its branches' states while it is current. */
export const liveBadges = (
  step: StepRow,
  instance?: { currentStepId: string | null; branches?: Parameters<typeof branchBadges>[0] },
) => [
  ...stepBadges(step),
  ...(instance?.currentStepId === step.id ? branchBadges(instance.branches ?? []) : []),
];

/** Where a route goes, in words. */
export const targetText = (to: Target) =>
  'end' in to
    ? 'End'
    : 'escalate' in to
      ? 'a person (inbox)'
      : 'step' in to
        ? to.step
        : `back to ${to.back}`;
