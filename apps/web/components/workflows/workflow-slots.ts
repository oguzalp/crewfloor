import type { Target, Transition, WorkflowStep } from '@crewfloor/shared';

/** The routes a step can have, and where each one lives in its transition. */
export type Slot =
  | 'complete'
  | 'success'
  | 'failed'
  | 'blocked'
  | 'pass'
  | 'fail'
  | 'handoff'
  | 'yes'
  | 'no'
  | 'work';

/** The routes a step can have, in the order its handles show. */
export function slotsOf(step: Pick<WorkflowStep, 'targetKind' | 'transition'>): Slot[] {
  if (step.targetKind === 'branch') return ['yes', 'no'];
  const t = step.transition;
  const main: Slot[] = t.on_verdict
    ? ['pass', 'fail']
    : t.on_outcome
      ? ['success', 'failed', 'blocked']
      : ['complete'];
  // #178: a merge step's way back for a pull request that needs work.
  if (step.targetKind === 'merge_gate') return [...main, 'work'];
  return step.targetKind === 'parallel' || step.targetKind === 'open_pr'
    ? main
    : [...main, 'handoff'];
}

export function routeOf(t: Transition, slot: Slot): Target | undefined {
  switch (slot) {
    case 'complete':
      return t.on_complete;
    case 'success':
    case 'failed':
    case 'blocked':
      return t.on_outcome?.[slot];
    case 'pass':
    case 'fail':
      return t.on_verdict?.[slot];
    case 'handoff':
      return t.on_handoff;
    case 'work':
      return t.on_needs_work;
    case 'yes':
    case 'no':
      return t.on_label?.[slot];
  }
}

const GROUP: Record<Slot, string | null> = {
  complete: null,
  handoff: null,
  work: null,
  success: 'on_outcome',
  failed: 'on_outcome',
  blocked: 'on_outcome',
  pass: 'on_verdict',
  fail: 'on_verdict',
  yes: 'on_label',
  no: 'on_label',
};
export const ALL_SLOTS = Object.keys(GROUP) as Slot[];

const KEY: Partial<Record<Slot, string>> = {
  complete: 'on_complete',
  handoff: 'on_handoff',
  work: 'on_needs_work',
};

/** The transition with one route set, or removed when `to` is undefined. */
export function withRoute(t: Transition, slot: Slot, to: Target | undefined): Transition {
  const next: Record<string, any> = structuredClone(t);
  const group = GROUP[slot];
  const key = KEY[slot] ?? slot;
  const holder = group ? (next[group] ??= {}) : next;
  if (to) holder[key] = to;
  else delete holder[key];
  return next as Transition;
}
