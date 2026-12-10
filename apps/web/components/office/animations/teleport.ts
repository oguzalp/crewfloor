import * as THREE from 'three';
import { tween, type Animation } from './tween';

const FADE_S = 0.35;

/** The figure fades out, jumps to `to` (relative to its desk), and fades back in. */
export function teleport(figure: THREE.Object3D, to: THREE.Vector3): Animation {
  const materials = new Set<THREE.Material>();
  figure.traverse((o) => {
    if (o instanceof THREE.Mesh) for (const m of [o.material].flat()) materials.add(m);
  });
  const fade = (opacity: number) => {
    const transparent = opacity < 1;
    for (const m of materials) {
      // three.js ignores opacity until the shader is rebuilt for the new transparency.
      if (m.transparent !== transparent) m.needsUpdate = true;
      Object.assign(m, { transparent, opacity });
    }
  };
  return tween(
    FADE_S * 2,
    (t) => {
      if (t >= FADE_S) figure.position.copy(to);
      // 1 → 0 while fading out, 0 → 1 while fading in.
      fade(Math.abs(t - FADE_S) / FADE_S);
    },
    () => {
      figure.position.copy(to);
      fade(1);
    },
  );
}
