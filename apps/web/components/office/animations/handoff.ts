import * as THREE from 'three';
import { release } from '../entities';
import { easeInOut, phase, tween, type Animation } from './tween';

export type HandoffParams = {
  world: THREE.Object3D;
  /** Where the card starts: the sender's desk, or the CEO Office for a workflow start. */
  from: THREE.Vector3;
  /** The target desk. */
  to: THREE.Vector3;
  /** The target department's colour, resolved for three.js. */
  color: string;
  /** The sender's figure (a child of its desk); omitted when nobody walks. */
  walker?: THREE.Object3D;
};

const CARD_S = 1.2;
const FADE_S = 0.5;
const PAUSE_S = 0.4;
const WALK_SPEED = 3.5;
const ARC_POINTS = 40;

/** A glowing card flies on an arc to the target desk, leaving a dashed trail; the sender walks over and back. */
export function handoff({ world, from, to, color, walker }: HandoffParams): Animation {
  const lift = 1.5 + from.distanceTo(to) * 0.15;
  const arc = (p: number) =>
    new THREE.Vector3().lerpVectors(from, to, p).setY(1.6 + Math.sin(Math.PI * p) * lift);
  const effect = new THREE.Group();
  const card = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.05, 0.36),
    new THREE.MeshBasicMaterial({ color, toneMapped: false }),
  );
  const trail = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(
      Array.from({ length: ARC_POINTS + 1 }, (_, i) => arc(i / ARC_POINTS)),
    ),
    new THREE.LineDashedMaterial({ color, dashSize: 0.25, gapSize: 0.18, transparent: true }),
  );
  trail.computeLineDistances();
  trail.geometry.setDrawRange(0, 0);
  effect.add(card, trail);
  world.add(effect);

  const walk = walker && walkRoute(walker, from, to);
  const total = Math.max(CARD_S + FADE_S, walk ? walk.seconds : 0);
  return tween(
    total,
    (t) => {
      const p = easeInOut(phase(t, 0, CARD_S));
      card.position.copy(arc(p));
      card.rotation.y = p * Math.PI * 2;
      card.visible = p < 1;
      trail.geometry.setDrawRange(0, Math.ceil(p * ARC_POINTS) + 1);
      trail.material.opacity = 1 - phase(t, CARD_S, FADE_S);
      walk?.at(t);
    },
    () => {
      release(effect, new Set());
      walk?.at(Infinity);
    },
  );
}

/** The sender stands beside the target desk, pauses, and walks back to its seat. */
function walkRoute(walker: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) {
  const home = walker.position.clone();
  // Stand on the side of the target desk that faces the sender.
  const side = Math.sign(from.x - to.x) || 1;
  // shortcut: a straight line that passes through desks; add waypoints along aisles if it looks wrong.
  // Measured from the sender's desk, not from `home`: the figure may sit at the team table.
  const away = new THREE.Vector3(to.x - from.x + side * 1.2, 0, to.z - from.z - 0.15);
  const leg = Math.min(3, Math.max(0.6, home.distanceTo(away) / WALK_SPEED));
  const heading = Math.atan2(away.x - home.x, away.z - home.z);
  return {
    seconds: leg * 2 + PAUSE_S,
    at(t: number) {
      const out = phase(t, 0, leg);
      const back = phase(t, leg + PAUSE_S, leg);
      const moving = (out > 0 && out < 1) || (back > 0 && back < 1);
      walker.position.lerpVectors(home, away, easeInOut(out) - easeInOut(back));
      walker.position.y = moving ? Math.abs(Math.sin(t * 12)) * 0.06 : home.y;
      walker.rotation.y = back > 0 && back < 1 ? heading + Math.PI : out < 1 ? heading : 0;
    },
  };
}
