import type * as THREE from 'three';
import { phase, tween, type Animation } from './tween';

export type FailedParams = {
  /** The seated figure; it shakes. */
  figure: THREE.Object3D;
  /** The desk monitor; it flickers red. */
  monitor?: THREE.MeshStandardMaterial;
  /** The error colour, resolved for three.js. */
  red: string;
};

const FLICKER_S = 1;
const SHAKE_S = 0.6;

/** The monitor flickers red and the figure shakes; the red desk ring stays (the model draws it). */
export function failed({ figure, monitor, red }: FailedParams): Animation {
  const homeX = figure.position.x;
  const glow = monitor?.emissive.clone();
  return tween(
    FLICKER_S,
    (t) => {
      monitor?.emissive.set(red);
      if (monitor) monitor.emissiveIntensity = Math.floor(t * 14) % 2 ? 0.1 : 1.2;
      figure.position.x = homeX + Math.sin(t * 70) * 0.07 * (1 - phase(t, 0, SHAKE_S));
    },
    () => {
      figure.position.x = homeX;
      if (glow) monitor?.emissive.copy(glow);
    },
  );
}
