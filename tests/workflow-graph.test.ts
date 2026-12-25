import { describe, expect, it } from 'vitest';
import type { Transition } from '@crewfloor/shared';
import { freshName } from '../apps/web/components/workflows/workflow-draft';
import {
  insertStep,
  orderSteps,
  removeStep,
  renameStep,
  setRoute,
  setStart,
  slotsOf,
  unreachableKeys,
  withRoute,
  type DraftStep,
} from '../apps/web/components/workflows/workflow-graph';

const step = (name: string, transition: Transition, targetKind = 'role'): DraftStep => ({
  key: name.toLowerCase(),
  name,
  targetKind: targetKind as DraftStep['targetKind'],
  target: 'Dev',
  promptTemplate: 'Do it',
  approvalBefore: false,
  transition,
});
const names = (steps: DraftStep[]) => steps.map((s) => s.name);

describe('canvas editor graph (#133)', () => {
  const develop = step('Develop', { on_complete: { step: 'QA' } });
  const qa = step('QA', {
    on_outcome: { success: { step: 'Merge' }, failed: { step: 'Develop' } },
  });
  const merge = step('Merge', { on_complete: { end: true } }, 'merge_gate');

  it('offers the handles each kind of step has', () => {
    expect(slotsOf(develop)).toEqual(['complete', 'handoff']);
    expect(slotsOf(qa)).toEqual(['success', 'failed', 'blocked', 'handoff']);
    expect(slotsOf(merge)).toEqual(['complete', 'work']);
    expect(
      slotsOf(
        step('B', { on_label: { label: 'x', yes: { end: true }, no: { end: true } } }, 'branch'),
      ),
    ).toEqual(['yes', 'no']);
    expect(
      slotsOf(step('V', { on_verdict: { pass: { end: true }, fail: { end: true } } })),
    ).toEqual(['pass', 'fail', 'handoff']);
  });

  it('derives the order from the start step and saves routes to earlier steps as back', () => {
    // Drawn out of order: Merge first in the list, but Develop is the start.
    const ordered = orderSteps([develop, merge, qa]);
    expect(names(ordered)).toEqual(['Develop', 'QA', 'Merge']);
    expect(ordered[1]!.transition.on_outcome).toEqual({
      success: { step: 'Merge' },
      failed: { back: 'Develop' },
    });
    // A `back` drawn forward becomes a plain step route.
    const odd = orderSteps([
      step('A', { on_complete: { back: 'B' } }),
      step('B', { on_complete: { end: true } }),
    ]);
    expect(odd[0]!.transition.on_complete).toEqual({ step: 'B' });
    // A route to itself is a back loop.
    const self = orderSteps([
      step('A', { on_outcome: { success: { end: true }, failed: { step: 'A' } } }),
    ]);
    expect(self[0]!.transition.on_outcome?.failed).toEqual({ back: 'A' });
  });

  it('puts unreachable steps last and reports them', () => {
    const lonely = step('Lonely', { on_complete: { end: true } });
    const steps = [develop, lonely, qa, merge];
    expect(names(orderSteps(steps))).toEqual(['Develop', 'QA', 'Merge', 'Lonely']);
    expect([...unreachableKeys(steps)]).toEqual(['lonely']);
  });

  it('re-points Start', () => {
    expect(names(orderSteps(setStart([develop, qa, merge], 'qa')))).toEqual([
      'QA',
      'Merge',
      'Develop',
    ]);
  });

  it('renames a step and every route that names it', () => {
    const renamed = renameStep([develop, qa, merge], 'develop', 'Build');
    expect(names(renamed)).toEqual(['Build', 'QA', 'Merge']);
    expect(renamed[0]!.key).toBe('develop');
    expect(renamed[1]!.transition.on_outcome?.failed).toEqual({ step: 'Build' });
  });

  it('removes a step and clears the routes to it', () => {
    const left = removeStep([develop, qa, merge], 'merge');
    expect(names(left)).toEqual(['Develop', 'QA']);
    expect(left[1]!.transition.on_outcome).toEqual({ failed: { step: 'Develop' } });
  });

  it('sets and clears single routes', () => {
    const t = withRoute({ on_complete: { end: true } }, 'handoff', { step: 'QA' });
    expect(t).toEqual({ on_complete: { end: true }, on_handoff: { step: 'QA' } });
    expect(withRoute(t, 'complete', undefined)).toEqual({ on_handoff: { step: 'QA' } });
    const routed = setRoute([develop], 'develop', 'complete', { escalate: true });
    expect(routed[0]!.transition.on_complete).toEqual({ escalate: true });
    expect(develop.transition.on_complete).toEqual({ step: 'QA' });
  });

  it('inserts a step on a route, keeping where the route went', () => {
    const review = step('Review', { on_complete: { end: true } });
    const next = insertStep([develop, qa, merge], review, { key: 'develop', slot: 'complete' });
    expect(names(next)).toEqual(['Develop', 'Review', 'QA', 'Merge']);
    expect(next[0]!.transition.on_complete).toEqual({ step: 'Review' });
    expect(next[1]!.transition.on_complete).toEqual({ step: 'QA' });
    expect(names(insertStep([develop], review))).toEqual(['Develop', 'Review']);
  });

  it('names a new step uniquely', () => {
    expect(freshName([step('Step 2', { on_complete: { end: true } })])).toBe('Step 3');
    expect(
      freshName([
        step('Step 2', { on_complete: { end: true } }),
        step('Step 3', { on_complete: { end: true } }),
      ]),
    ).toBe('Step 4');
  });
});

describe('canvas nodes as targets (#133)', () => {
  it('maps End, Person and steps, and finds the routes to a node', async () => {
    const { targetFor, slotsTo } = await import('../apps/web/components/workflows/workflow-graph');
    const a = step('A', {
      on_outcome: { success: { end: true }, failed: { step: 'B' }, blocked: { escalate: true } },
    });
    const b = step('B', { on_complete: { back: 'A' } });
    const steps = [a, b];
    expect(targetFor('end', steps)).toEqual({ end: true });
    expect(targetFor('escalate', steps)).toEqual({ escalate: true });
    expect(targetFor('b', steps)).toEqual({ step: 'B' });
    expect(targetFor('nope', steps)).toBeUndefined();
    expect(slotsTo(a, 'end', steps)).toEqual(['success']);
    expect(slotsTo(a, 'b', steps)).toEqual(['failed']);
    expect(slotsTo(a, 'escalate', steps)).toEqual(['blocked']);
    expect(slotsTo(b, 'a', steps)).toEqual(['complete']);
  });
});

describe('canvas draft check (#133)', () => {
  it('saves in derived order with ids and positions, and keys errors by step', async () => {
    const { checkDraft, newDraftStep } =
      await import('../apps/web/components/workflows/workflow-draft');
    const workflow = {
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Flow',
      projectId: '00000000-0000-4000-8000-000000000002',
      trigger: null,
      enabled: false,
      loopLimit: 3,
      maxDepth: 8,
      steps: [],
    };
    const qa = {
      ...step('QA', { on_outcome: { success: { end: true }, failed: { step: 'Develop' } } }),
      id: '00000000-0000-4000-8000-0000000000aa',
      canvas: { x: 8, y: 16 },
    };
    const develop = step('Develop', { on_complete: { step: 'QA' } });
    const ok = checkDraft(workflow, [develop, qa]);
    expect(ok.body?.steps.map((s) => [s.name, s.id, s.canvas])).toEqual([
      ['Develop', undefined, undefined],
      ['QA', qa.id, { x: 8, y: 16 }],
    ]);
    expect(ok.body?.steps[1]!.transition.on_outcome?.failed).toEqual({ back: 'Develop' });
    const fresh = newDraftStep('role', [develop, qa], []);
    expect(fresh).toMatchObject({ name: 'Step 3', targetKind: 'role', target: '' });
    const bad = checkDraft(workflow, [develop, qa, fresh]);
    expect(bad.body).toBeNull();
    expect(bad.byStep.get(fresh.key)).toBe('Choose who runs this step');
    expect([...bad.unreachable]).toEqual([fresh.key]);
  });
});
