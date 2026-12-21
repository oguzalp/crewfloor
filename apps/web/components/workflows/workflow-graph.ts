import { type Target, type Transition, type WorkflowStep } from '@crewfloor/shared';

/**
 * #133: the canvas editor's draft and the pure edits on it. A draft step has a `key` that stays
 * the same through renames (its id once saved, `new-…` before). Routes may point anywhere while
 * editing; `orderSteps` derives the saved order from the graph and turns every route that points
 * to the same or an earlier step into `back`, so the loop rule always holds.
 */
export type DraftStep = WorkflowStep & { key: string };
export type Slot =
  'complete' | 'success' | 'failed' | 'blocked' | 'pass' | 'fail' | 'handoff' | 'yes' | 'no';

/** The routes a step can have, in the order its handles show. */
export function slotsOf(step: Pick<WorkflowStep, 'targetKind' | 'transition'>): Slot[] {
  if (step.targetKind === 'branch') return ['yes', 'no'];
  const t = step.transition;
  const main: Slot[] = t.on_verdict
    ? ['pass', 'fail']
    : t.on_outcome
      ? ['success', 'failed', 'blocked']
      : ['complete'];
  return ['merge_gate', 'parallel'].includes(step.targetKind) ? main : [...main, 'handoff'];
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
    case 'yes':
    case 'no':
      return t.on_label?.[slot];
  }
}

const GROUP: Record<Slot, string | null> = {
  complete: null,
  handoff: null,
  success: 'on_outcome',
  failed: 'on_outcome',
  blocked: 'on_outcome',
  pass: 'on_verdict',
  fail: 'on_verdict',
  yes: 'on_label',
  no: 'on_label',
};
const ALL_SLOTS = Object.keys(GROUP) as Slot[];

/** The transition with one route set, or removed when `to` is undefined. */
export function withRoute(t: Transition, slot: Slot, to: Target | undefined): Transition {
  const next: Record<string, any> = structuredClone(t);
  const group = GROUP[slot];
  const key = slot === 'complete' ? 'on_complete' : slot === 'handoff' ? 'on_handoff' : slot;
  const holder = group ? (next[group] ??= {}) : next;
  if (to) holder[key] = to;
  else delete holder[key];
  return next as Transition;
}

export const setRoute = (steps: DraftStep[], key: string, slot: Slot, to: Target | undefined) =>
  steps.map((s) => (s.key === key ? { ...s, transition: withRoute(s.transition, slot, to) } : s));

const targetName = (to: Target) => ('step' in to ? to.step : 'back' in to ? to.back : null);
const retarget = (to: Target, name: string): Target =>
  'back' in to ? { back: name } : { step: name };

function mapTargets(t: Transition, fn: (to: Target) => Target | undefined): Transition {
  let next = t;
  for (const slot of ALL_SLOTS) {
    const to = routeOf(t, slot);
    if (to) next = withRoute(next, slot, fn(to));
  }
  return next;
}

/** Renames a step and every route that names it. */
export function renameStep(steps: DraftStep[], key: string, name: string) {
  const old = steps.find((s) => s.key === key)?.name;
  return steps.map((s) => ({
    ...s,
    name: s.key === key ? name : s.name,
    transition: mapTargets(s.transition, (to) =>
      targetName(to) === old ? retarget(to, name) : to,
    ),
  }));
}

/** Removes a step and clears the routes that went to it. */
export function removeStep(steps: DraftStep[], key: string) {
  const gone = steps.find((s) => s.key === key)?.name;
  return steps
    .filter((s) => s.key !== key)
    .map((s) => ({
      ...s,
      transition: mapTargets(s.transition, (to) => (targetName(to) === gone ? undefined : to)),
    }));
}

/** Makes a step the start (first) step. */
export const setStart = (steps: DraftStep[], key: string) => [
  ...steps.filter((s) => s.key === key),
  ...steps.filter((s) => s.key !== key),
];

/** Adds `step`; with `after`, the step goes between `after` and where its first route went. */
export function insertStep(
  steps: DraftStep[],
  step: DraftStep,
  after?: { key: string; slot: Slot },
) {
  if (!after) return [...steps, step];
  const source = steps.find((s) => s.key === after.key);
  if (!source) return [...steps, step];
  const old = routeOf(source.transition, after.slot);
  const slot = slotsOf(step)[0]!;
  const added = {
    ...step,
    transition: old ? withRoute(step.transition, slot, old) : step.transition,
  };
  const at = steps.indexOf(source) + 1;
  const next = [...steps.slice(0, at), added, ...steps.slice(at)];
  return setRoute(next, after.key, after.slot, { step: step.name });
}

/** Steps in walk order from the start step: depth first along each step's routes. */
function walk(steps: DraftStep[]) {
  const byName = new Map(steps.map((s) => [s.name, s]));
  const seen = new Set<string>();
  const order: DraftStep[] = [];
  const visit = (step: DraftStep) => {
    if (seen.has(step.key)) return;
    seen.add(step.key);
    order.push(step);
    for (const slot of slotsOf(step)) {
      const to = routeOf(step.transition, slot);
      const next = to && targetName(to) ? byName.get(targetName(to)!) : undefined;
      if (next) visit(next);
    }
  };
  if (steps[0]) visit(steps[0]);
  return { order, unreachable: steps.filter((s) => !seen.has(s.key)) };
}

/** Keys of the steps no route reaches from the start step. */
export const unreachableKeys = (steps: DraftStep[]) =>
  new Set(walk(steps).unreachable.map((s) => s.key));

/** The order to save: walk order, then unreachable steps; routes to this or earlier steps are `back`. */
export function orderSteps(steps: DraftStep[]): DraftStep[] {
  const { order, unreachable } = walk(steps);
  const ordered = [...order, ...unreachable];
  const index = new Map(ordered.map((s, i) => [s.name, i]));
  return ordered.map((s, i) => ({
    ...s,
    transition: mapTargets(s.transition, (to) => {
      const name = targetName(to);
      if (name === null || !index.has(name)) return to;
      return index.get(name)! <= i ? { back: name } : { step: name };
    }),
  }));
}

/** The target a canvas node stands for: End, Person, or a step by its key. */
export function targetFor(nodeId: string, steps: DraftStep[]): Target | undefined {
  if (nodeId === 'end') return { end: true };
  if (nodeId === 'escalate') return { escalate: true };
  const step = steps.find((s) => s.key === nodeId);
  return step && { step: step.name };
}

/** The routes of a step that go to a canvas node. */
export function slotsTo(step: DraftStep, nodeId: string, steps: DraftStep[]) {
  const target = targetFor(nodeId, steps);
  if (!target) return [];
  const same = (to: Target) =>
    'end' in target
      ? 'end' in to
      : 'escalate' in target
        ? 'escalate' in to
        : targetName(to) === targetName(target);
  return slotsOf(step).filter((slot) => {
    const to = routeOf(step.transition, slot);
    return to && same(to);
  });
}
