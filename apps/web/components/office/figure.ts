import * as THREE from 'three';
import { box, material, type ThemeMaterials } from './build';
import type { OfficeAgent } from './model';

const skins = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac'];
/** A stable skin tone per id, so a figure keeps its look across reloads. */
export const skinFor = (id: string) =>
  skins[[...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % skins.length];

export type Character = ReturnType<typeof makeCharacter>;

/** Low-poly figure: legs, capsule body, head, hair cap, eyes, arms on shoulder pivots. */
export function makeCharacter(skin: string, shirt: string, scale = 1) {
  const g = new THREE.Group();
  const shirtM = material(shirt);
  const skinM = material(skin);
  const pantsM = material('#2b3036');
  box([0.16, 0.5, 0.18], pantsM, [-0.12, 0.25, 0], g);
  box([0.16, 0.5, 0.18], pantsM, [0.12, 0.25, 0], g);
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.27, 0.42, 6, 16), shirtM);
  body.position.y = 0.95;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 24, 16), skinM);
  head.position.y = 1.55;
  const hair = new THREE.Mesh(
    new THREE.SphereGeometry(0.25, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
    material('#2a1f1a'),
  );
  hair.position.y = 1.58;
  hair.rotation.x = -0.25;
  body.castShadow = head.castShadow = true;
  g.add(body, head, hair);
  const eyeM = material('#111111');
  for (const x of [-0.08, 0.08]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 8), eyeM);
    eye.position.set(x, 1.57, 0.22);
    g.add(eye);
  }
  const arm = (side: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.34, 1.22, 0);
    box([0.12, 0.48, 0.12], shirtM, [0, -0.24, 0], pivot);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), skinM);
    hand.position.y = -0.5;
    pivot.add(hand);
    g.add(pivot);
    return pivot;
  };
  const armL = arm(-1);
  const armR = arm(1);
  g.scale.setScalar(scale);
  return { g, body, head, armL, armR };
}

/** A floor ring under a figure; its material is its own so the colour can change per figure. */
export function makeRing(inner: number, outer: number, color: string) {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(inner, outer, 40),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  return ring;
}

/**
 * Desk, monitor, keyboard, chair, the seated agent and its ring; the hit box selects the agent.
 * `alarm` is the red ring around the desk after a failed run, hidden until the model shows one.
 */
export function buildDesk(mats: ThemeMaterials, skin: string, shirt: string) {
  const root = new THREE.Group();
  box([1.7, 0.08, 0.85], mats.deskTop, [0, 0.76, 0.55], root);
  for (const [x, z] of [
    [-0.78, 0.2],
    [0.78, 0.2],
    [-0.78, 0.9],
    [0.78, 0.9],
  ])
    box([0.06, 0.74, 0.06], mats.desk, [x, 0.37, z], root);
  box([0.08, 0.28, 0.08], mats.dark, [0, 0.92, 0.78], root);
  const monitor = new THREE.MeshStandardMaterial({
    color: '#1c2328',
    emissive: new THREE.Color('#2dd4bf'),
    emissiveIntensity: 0,
    roughness: 0.4,
  });
  box([0.95, 0.56, 0.06], monitor, [0, 1.3, 0.8], root);
  box([0.5, 0.03, 0.18], mats.dark, [0, 0.81, 0.45], root);
  const chair = new THREE.Group();
  chair.position.set(0, 0, -0.55);
  box([0.6, 0.08, 0.55], mats.chair, [0, 0.48, 0], chair);
  box([0.6, 0.7, 0.08], mats.chair, [0, 0.85, -0.28], chair);
  box([0.06, 0.44, 0.06], mats.dark, [0, 0.24, 0], chair);
  root.add(chair);
  const character = makeCharacter(skin, shirt);
  character.g.position.set(0, 0, -0.15);
  const ring = makeRing(0.62, 0.78, '#7b8a91');
  ring.position.set(0, 0.06, -0.15);
  const hit = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 2.2, 1.9),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hit.position.set(0, 1.1, 0.2);
  const alarm = makeRing(1.3, 1.45, '#f2616b');
  alarm.position.set(0, 0.05, 0.25);
  alarm.visible = false;
  root.add(character.g, ring, alarm, hit);
  return { root, character, ring, alarm, monitor, hit };
}

/** Where the figure stands relative to its desk: its chair, or its Meeting stool at the team table. */
export const seatOffset = ({ desk, seat }: Pick<OfficeAgent, 'desk' | 'seat'>) =>
  seat
    ? new THREE.Vector3(seat[0] - desk[0], 0, seat[1] - desk[1])
    : new THREE.Vector3(0, 0, -0.15);

/** Translucent grey figure for an external session. */
export function makeGuest() {
  const guest = makeCharacter('#cfd8dc', '#94a3b8', 0.9);
  guest.g.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      Object.assign(o.material, { transparent: true, opacity: 0.42 });
      o.castShadow = false;
    }
  });
  return guest;
}
