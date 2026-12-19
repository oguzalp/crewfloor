import { describe, expect, it } from 'vitest';
import type { Transition } from '@crewfloor/shared';
import {
  END,
  ESCALATE,
  START,
  instancePath,
  routesOf,
  workflowEdges,
  type FlowStep,
} from '../apps/web/components/workflows/workflow-edges';
import {
  LANE_BASE,
  LANE_GAP,
  layoutWorkflow,
} from '../apps/web/components/workflows/workflow-layout';

const step = (id: string, transition: Transition, targetKind = 'role'): FlowStep => ({
  id,
  name: id,
  targetKind,
  transition,
});
const byId = (edges: ReturnType<typeof workflowEdges>) => new Map(edges.map((e) => [e.id, e]));

describe('workflow diagram edges (#129)', () => {
  const dev = step('dev', { on_complete: { step: 'qa' } });
  const qa = step('qa', {
    on_outcome: { success: { step: 'merge' }, failed: { back: 'dev' } },
  });
  const merge = step('merge', { on_complete: { end: true } }, 'merge_gate');

  it('draws Start, every route, the implicit blocked escalate and a dashed back loop', () => {
    const edges = byId(workflowEdges([dev, qa, merge]));
    expect([...edges.keys()].sort()).toEqual(
      [
        `${START}->dev`,
        'dev->qa',
        'qa->merge',
        'qa->dev',
        `qa->${ESCALATE}`,
        `merge->${END}`,
      ].sort(),
    );
    expect(edges.get('qa->dev')).toMatchObject({ labels: ['failed'], tone: 'failed', loop: true });
    expect(edges.get('qa->merge')).toMatchObject({
      labels: ['success'],
      tone: 'success',
      loop: false,
    });
    expect(edges.get(`qa->${ESCALATE}`)).toMatchObject({ labels: ['blocked'], tone: 'blocked' });
    expect(edges.get('dev->qa')).toMatchObject({ labels: [], tone: 'neutral' });
  });

  it('uses an explicit blocked route instead of the implicit escalate', () => {
    const t: Transition = {
      on_outcome: { success: { end: true }, failed: { end: true }, blocked: { step: 'x' } },
    };
    expect(routesOf(t).map((r) => r.label)).toEqual(['success', 'failed', 'blocked']);
  });

  it('merges routes to one target into one edge with both labels', () => {
    const s = step('a', { on_outcome: { success: { end: true }, failed: { end: true } } });
    const edges = byId(workflowEdges([s]));
    expect(edges.get(`a->${END}`)).toMatchObject({
      labels: ['success', 'failed'],
      tone: 'neutral',
    });
  });

  it('maps old verdicts, hand-offs and branch labels', () => {
    const edges = byId(
      workflowEdges([
        step('a', {
          on_verdict: { pass: { step: 'b' }, fail: { escalate: true } },
          on_handoff: { step: 'c' },
        }),
        step('b', { on_label: { label: 'ui', yes: { step: 'c' }, no: { end: true } } }, 'branch'),
        step('c', { on_complete: { end: true } }),
      ]),
    );
    expect(edges.get('a->b')?.labels).toEqual(['pass']);
    expect(edges.get(`a->${ESCALATE}`)?.labels).toEqual(['fail', 'blocked']);
    expect(edges.get('a->c')?.labels).toEqual(['hand-off']);
    expect(edges.get('b->c')?.labels).toEqual(['yes']);
    expect(edges.get(`b->${END}`)?.labels).toEqual(['no']);
  });

  it('skips a route to an unknown step', () => {
    const edges = workflowEdges([step('a', { on_complete: { step: 'gone' } })]);
    expect(edges.map((e) => e.id)).toEqual([`${START}->a`]);
  });

  it('follows an instance through its hand-offs and fills in a branch step', () => {
    const steps = [
      step('a', { on_complete: { step: 'b' } }),
      step('b', { on_label: { label: 'x', yes: { step: 'c' }, no: { end: true } } }, 'branch'),
      step('c', { on_outcome: { success: { end: true }, failed: { back: 'a' } } }),
    ];
    const edges = workflowEdges(steps);
    const path = instancePath(
      steps,
      edges,
      [
        { toStepId: 'a', reason: 'start' },
        { toStepId: 'a', reason: 'nudge' },
        { toStepId: 'c', reason: 'next' },
        { toStepId: null, reason: 'end' },
      ],
      true,
    );
    expect([...path.nodes]).toEqual([START, 'a', 'b', 'c', END]);
    expect([...path.edges].sort()).toEqual([`${START}->a`, 'a->b', 'b->c', `c->${END}`].sort());
  });

  it('has no path without hand-offs', () => {
    const path = instancePath([dev], workflowEdges([dev]), [], false);
    expect(path.nodes.size).toBe(0);
  });
});

describe('workflow diagram layout (#129)', () => {
  it('stacks Start, the steps in order and End, curving skips right and loops left', () => {
    const steps = [
      step('a', { on_complete: { step: 'b' } }),
      step('b', {
        on_outcome: { success: { step: 'c' }, failed: { back: 'a' }, blocked: { end: true } },
      }),
      step('c', { on_outcome: { success: { end: true }, failed: { back: 'a' } } }),
    ];
    const edges = workflowEdges(steps);
    const { positions, geometry } = layoutWorkflow(['a', 'b', 'c'], edges);
    const ys = positions.filter((p) => p.id !== ESCALATE).map((p) => [p.id, p.y]);
    expect(ys.map(([id]) => id)).toEqual([START, 'a', 'b', 'c', END]);
    expect(ys.every(([, y], i) => i === 0 || (y as number) > (ys[i - 1]![1] as number))).toBe(true);
    expect(geometry.get('a->b')).toEqual({ side: 'down', offset: 0 });
    expect(geometry.get(`b->${END}`)).toEqual({ side: 'right', offset: LANE_BASE });
    // b->a spans 1..2 and c->a spans 1..3: they overlap, so the longer one takes the next lane.
    expect(geometry.get('b->a')).toEqual({ side: 'left', offset: LANE_BASE });
    expect(geometry.get('c->a')).toEqual({ side: 'left', offset: LANE_BASE + LANE_GAP });
    // c's blocked report escalates: the Person node sits right of the column.
    expect(geometry.get(`c->${ESCALATE}`)).toEqual({ side: 'escalate', offset: 0 });
    expect(positions.find((p) => p.id === ESCALATE)!.x).toBeGreaterThan(240);
  });

  it('draws a step that goes back to itself as a left loop', () => {
    const s = step('a', { on_outcome: { success: { end: true }, failed: { back: 'a' } } });
    const { geometry } = layoutWorkflow(['a'], workflowEdges([s]));
    expect(geometry.get('a->a')?.side).toBe('left');
  });
});

describe('saved positions on the diagram (#133)', () => {
  it('moves saved steps and keeps Start above the first and End below the lowest', async () => {
    const { placeSaved, ROW_GAP, PILL_HEIGHT, STEP_HEIGHT } =
      await import('../apps/web/components/workflows/workflow-layout');
    const steps = [
      step('a', { on_complete: { step: 'b' } }),
      step('b', { on_complete: { end: true } }),
    ];
    const { positions } = layoutWorkflow(['a', 'b'], workflowEdges(steps));
    expect(placeSaved(positions, ['a', 'b'], new Map())).toBe(positions);
    const placed = placeSaved(positions, ['a', 'b'], new Map([['a', { x: 400, y: 600 }]]));
    const at = (id: string) => placed.find((p) => p.id === id)!;
    expect(at('a')).toMatchObject({ x: 400, y: 600 });
    expect(at(START).y).toBe(600 - PILL_HEIGHT - ROW_GAP);
    expect(at(END).y).toBe(600 + STEP_HEIGHT + ROW_GAP);
  });
});
