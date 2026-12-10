import * as THREE from 'three';
import { release } from '../entities';
import { makeRing } from '../figure';
import { phase, tween, type Animation } from './tween';

export type BurstParams = {
  world: THREE.Object3D;
  /** The desk position. */
  at: THREE.Vector3;
  /** Colour of the ring that spreads out, resolved for three.js. */
  ring: string;
  /** Confetti colours, resolved for three.js. */
  confetti: string[];
};

export const BURST_S = 1.6;
const PIECES = 36;
const GRAVITY = 9;

/** A ring spreads out from the desk and confetti bursts up; a merged pull request (and a new desk) shows it. */
export function burst({ world, at, ring: ringColor, confetti }: BurstParams): Animation {
  const effect = new THREE.Group();
  effect.position.copy(at);
  const ring = makeRing(0.9, 1.1, ringColor);
  ring.position.y = 0.08;
  const piece = new THREE.BoxGeometry(0.12, 0.02, 0.08);
  const pieces = Array.from({ length: PIECES }, (_, i) => {
    const mesh = new THREE.Mesh(
      piece,
      new THREE.MeshBasicMaterial({ color: confetti[i % confetti.length], transparent: true }),
    );
    const angle = (i / PIECES) * Math.PI * 2;
    const speed = 1.5 + Math.random() * 2;
    const velocity = new THREE.Vector3(
      Math.cos(angle) * speed,
      4 + Math.random() * 2.5,
      Math.sin(angle) * speed,
    );
    return { mesh, velocity, spin: 4 + Math.random() * 8 };
  });
  effect.add(ring, ...pieces.map((p) => p.mesh));
  world.add(effect);
  return tween(
    BURST_S,
    (t) => {
      const fade = 1 - phase(t, BURST_S * 0.6, BURST_S * 0.4);
      ring.scale.setScalar(1 + phase(t, 0, 1) * 1.8);
      ring.material.opacity = 1 - phase(t, 0, 1);
      for (const { mesh, velocity, spin } of pieces) {
        mesh.position.set(
          velocity.x * t,
          1.2 + velocity.y * t - (GRAVITY * t * t) / 2,
          velocity.z * t,
        );
        mesh.rotation.set(t * spin, t * spin * 0.7, 0);
        mesh.material.opacity = fade;
      }
    },
    () => release(effect, new Set()),
  );
}
