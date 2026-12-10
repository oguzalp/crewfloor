import type * as THREE from 'three';
import { BURST_S, burst } from './merge';
import { easeOutBack, phase, tween, type Animation } from './tween';

export type ArriveParams = {
  world: THREE.Object3D;
  /** The new desk (its root group). */
  desk: THREE.Object3D;
  /** The department colour, resolved for three.js. */
  color: string;
};

const GROW_S = 0.7;

/** A new agent's desk grows in with a bounce and a burst in its department colour. */
export function arrive({ world, desk, color }: ArriveParams): Animation {
  const pop = burst({ world, at: desk.position, ring: color, confetti: [color] });
  let last = 0;
  return tween(
    BURST_S,
    (t) => {
      // Not quite 0: a zero scale breaks three.js matrix maths.
      desk.scale.setScalar(Math.max(0.01, easeOutBack(phase(t, 0, GROW_S))));
      pop.update(t - last);
      last = t;
    },
    () => {
      desk.scale.setScalar(1);
      pop.finish();
    },
  );
}
