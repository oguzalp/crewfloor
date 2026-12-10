import type * as THREE from 'three';
import { phase, tween, type Animation } from './tween';

const SWAY_S = 1.6;

/** The figure sways side to side, slowing to a stop, when its run completes. */
export function done(figure: THREE.Object3D): Animation {
  return tween(
    SWAY_S,
    (t) => (figure.rotation.z = Math.sin(t * 9) * 0.22 * (1 - phase(t, 0, SWAY_S))),
    () => (figure.rotation.z = 0),
  );
}
