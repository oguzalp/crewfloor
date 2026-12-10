import * as THREE from 'three';
import type { EventRow } from '../../shell/lib/event-stream';
import type { OfficeAgent, OfficeModel } from '../model';
import { arrive } from './arrive';
import { done } from './done';
import { changesBetween, createEventGate, effectFor, type OfficeEffect } from './effects';
import { seatOffset } from '../figure';
import { failed } from './failed';
import { handoff } from './handoff';
import { burst } from './merge';
import { createAnimationQueue } from './queue';
import { teleport } from './teleport';
import { tween, type Animation } from './tween';

type Desk = {
  root: THREE.Object3D;
  character: { g: THREE.Object3D };
  monitor?: THREE.MeshStandardMaterial;
};
type Stage = {
  world: THREE.Object3D;
  colorOf: (css: string) => string;
  entities: { deskOf: (agentId: string) => Desk | undefined };
  /** Counts started effects on the canvas (`data-handoffs`, …) so browser tests can see them. */
  canvas: HTMLElement;
  reduced: boolean;
};

const counters: Record<OfficeEffect['kind'], string> = {
  handoff: 'handoffs',
  failed: 'failures',
  done: 'completions',
  merge: 'merges',
  arrive: 'arrivals',
  table: 'tableMoves',
};
const CONFETTI = [
  '--status-done',
  '--dept-qa',
  '--dept-ceo',
  '--dept-marketing',
  '--dept-engineering',
];
const nothing = () =>
  tween(
    0,
    () => {},
    () => {},
  );

/** Turns new events and model changes into queued office effects. */
export function createEffectPlayer(stage: Stage) {
  const queue = createAnimationQueue();
  const fresh = createEventGate(Date.now());
  let model: OfficeModel | null = null;
  const agentOf = (id: string | null) => model?.agents.find((a) => a.id === id);

  /** Built when its turn comes, so it starts from where the desk and figures are then. */
  function start(effect: OfficeEffect): Animation {
    const target = agentOf(effect.to);
    const desk = stage.entities.deskOf(effect.to);
    // The agent left the floor while this waited its turn: nothing to show.
    if (!model || !target || !desk) return nothing();
    const { dataset } = stage.canvas;
    const counter = counters[effect.kind];
    dataset[counter] = String(Number(dataset[counter] ?? 0) + 1);
    const { world, colorOf } = stage;
    const at = new THREE.Vector3(target.desk[0], 0, target.desk[1]);
    switch (effect.kind) {
      case 'handoff':
        return startHandoff(model, effect.from, target, at);
      case 'failed':
        return failed({
          figure: desk.character.g,
          monitor: desk.monitor,
          red: colorOf('var(--status-stopped)'),
        });
      case 'done':
        return done(desk.character.g);
      case 'merge':
        return burst({
          world,
          at,
          ring: colorOf('var(--status-done)'),
          confetti: CONFETTI.map((token) => colorOf(`var(${token})`)),
        });
      case 'arrive':
        return arrive({ world, desk: desk.root, color: colorOf(target.color) });
      case 'table':
        // Where the agent belongs when its turn comes: a quick in-and-out fades only once.
        // shortcut: a lane that collapses past 5 effects can drop this move, leaving the figure
        // where it was until the next table change; snap seats in setModel if that shows up.
        return teleport(desk.character.g, seatOffset(target));
    }
  }

  function startHandoff(
    current: OfficeModel,
    from: string | null,
    target: OfficeAgent,
    to: THREE.Vector3,
  ) {
    const sender = from === target.id ? undefined : agentOf(from);
    const ceo = current.zones.find((z) => z.kind === 'ceo')!;
    const [x, z] = sender?.desk ?? [ceo.x, ceo.z];
    return handoff({
      world: stage.world,
      from: new THREE.Vector3(x, 0, z),
      to,
      color: stage.colorOf(target.color),
      walker: sender && stage.entities.deskOf(sender.id)?.character.g,
    });
  }

  function enqueue(effects: (OfficeEffect | null)[]) {
    // Reduced motion shows only the end state, which the model already draws.
    if (stage.reduced || !model) return;
    const seated = new Set(model.agents.map((a) => a.id));
    for (const effect of effects)
      if (effect && seated.has(effect.to)) queue.push(effect.key, () => start(effect));
  }

  return {
    setModel(next: OfficeModel) {
      const prev = model;
      model = next;
      // Reduced motion: figures jump straight to the table or back to their desks.
      if (stage.reduced)
        for (const agent of next.agents)
          stage.entities.deskOf(agent.id)?.character.g.position.copy(seatOffset(agent));
      // The first model is what the office looked like on load: nothing to animate.
      if (prev) enqueue(changesBetween(prev, next));
    },
    play(events: EventRow[]) {
      const deskOfRun = (runId: string) => model?.agents.find((a) => a.runIds.includes(runId))?.id;
      enqueue(fresh(events).map((event) => effectFor(event, deskOfRun)));
    },
    update: queue.update,
    playing: queue.playing,
    clear: queue.clear,
  };
}
