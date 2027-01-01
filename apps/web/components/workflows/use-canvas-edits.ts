import { useMemo } from 'react';
import type { CanvasEditing } from './workflow-canvas';
import { ESCALATE, START } from './workflow-edges';
import {
  insertStep,
  removeStep,
  setRoute,
  setStart,
  slotsOf,
  slotsTo,
  targetFor,
  withRoute,
  type DraftStep,
  type Slot,
} from './workflow-graph';
import { newDraftStep, type StepKind } from './workflow-draft';

type Row = Record<string, any>;
type Set = (next: (d: DraftStep[]) => DraftStep[]) => void;
type At = { x: number; y: number };
const KINDS: StepKind[] = ['agent', 'role', 'open_pr', 'merge_gate', 'branch', 'parallel'];
const split = (edgeId: string) => edgeId.split('->') as [string, string];

/** The routes from a step to a node; a step's implicit escalate edge (#106) is its blocked route. */
function routesTo(step: DraftStep, nodeId: string, steps: DraftStep[]): Slot[] {
  const slots = slotsTo(step, nodeId, steps);
  if (slots.length || nodeId !== ESCALATE) return slots;
  return slotsOf(step).includes('blocked') ? ['blocked'] : [];
}

/**
 * #133: what each canvas gesture does to the draft. Every change goes through `set`, so it is one
 * undo step; a new step is selected so its panel opens.
 */
export function useCanvasEdits(
  draft: DraftStep[],
  set: Set,
  agents: Row[],
  select: (key: string | null) => void,
) {
  return useMemo(() => {
    // Made outside the state updater (which may run twice), then selected so its panel opens.
    const create = (kind: string, canvas: At | null = null) => {
      const step = newDraftStep(
        KINDS.includes(kind as StepKind) ? (kind as StepKind) : 'role',
        draft,
        agents,
      );
      select(step.key);
      return { ...step, canvas };
    };
    const connect = (d: DraftStep[], source: string, slot: string, target: string) => {
      if (source === START) return d.some((s) => s.key === target) ? setStart(d, target) : d;
      return setRoute(d, source, slot as Slot, targetFor(target, d));
    };
    const editing: CanvasEditing = {
      onConnect: (source, slot, target) => set((d) => connect(d, source, slot, target)),
      onConnectToPane: (source, slot, at) => {
        const step = create('role', at);
        set((d) => connect([...d, step], source, slot, step.key));
      },
      onReconnect: (edgeId, target) =>
        set((d) => {
          const [source, old] = split(edgeId);
          const step = d.find((s) => s.key === source);
          if (!step) return d;
          return routesTo(step, old, d).reduce(
            (acc, slot) => connect(acc, source, slot, target),
            d,
          );
        }),
      onDeleteEdges: (ids) =>
        set((d) =>
          ids.reduce((acc, id) => {
            const [source, target] = split(id);
            const step = acc.find((s) => s.key === source);
            if (!step) return acc;
            return slotsTo(step, target, acc).reduce(
              (a, slot) => setRoute(a, source, slot, undefined),
              acc,
            );
          }, d),
        ),
      onMove: (key, at) => set((d) => d.map((s) => (s.key === key ? { ...s, canvas: at } : s))),
      onDropKind: (kind, at) => {
        const step = create(kind, at);
        set((d) => [...d, step]);
      },
      onInsert: (edgeId) => {
        const step = create('role');
        set((d) => {
          const [source, target] = split(edgeId);
          if (source === START) {
            const first = d[0];
            const routed = first
              ? {
                  ...step,
                  transition: withRoute(step.transition, 'complete', { step: first.name }),
                }
              : step;
            return setStart([...d, routed], step.key);
          }
          const from = d.find((s) => s.key === source);
          const slot = from && routesTo(from, target, d)[0];
          return slot ? insertStep(d, step, { key: source, slot }) : [...d, step];
        });
      },
    };
    /** Palette buttons: after the selected step (on its first route), else at the end. */
    const add = (kind: StepKind, after: string | null) => {
      const step = create(kind);
      set((d) => {
        const from = d.find((s) => s.key === after);
        return from
          ? insertStep(d, step, { key: from.key, slot: slotsOf(from)[0]! })
          : [...d, step];
      });
    };
    const remove = (key: string) => {
      set((d) => (d.length > 1 ? removeStep(d, key) : d));
      select(null);
    };
    return { editing, add, remove };
  }, [draft, set, agents, select]);
}
