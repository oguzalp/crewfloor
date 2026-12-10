import * as THREE from 'three';
import { stoolSpots, type Zone } from './layout';

// Ported from docs/design/prototype/index.html (scene section); positions and sizes are the approved look.
export type Theme = 'dark' | 'light';
const themeColors: Record<Theme, Record<string, string>> = {
  dark: {
    floor: '#273138',
    base: '#151b1f',
    wall: '#2f3b43',
    desk: '#46515a',
    deskTop: '#65717a',
    dark: '#1d2428',
    chair: '#36424a',
  },
  light: {
    floor: '#e8e6df',
    base: '#d6d3ca',
    wall: '#f4f2ec',
    desk: '#c9c3b8',
    deskTop: '#f2efe8',
    dark: '#3c4449',
    chair: '#7d868c',
  },
};

export const material = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0.05, ...extra });

/** Materials shared by every desk and prop; recoloured on a theme change, disposed once. */
export function createThemeMaterials() {
  return {
    floor: material('#20282d'),
    base: material('#161c20'),
    wall: material('#253037'),
    desk: material('#3a4248'),
    deskTop: material('#4b555c'),
    dark: material('#1b2125'),
    chair: material('#2c3439'),
    plant: material('#3f9d6a'),
    pot: material('#c9b8a3'),
    glass: new THREE.MeshStandardMaterial({
      color: '#9fd6ff',
      transparent: true,
      opacity: 0.12,
      roughness: 0.1,
    }),
  };
}
export type ThemeMaterials = ReturnType<typeof createThemeMaterials>;

export function applyTheme(mats: ThemeMaterials, theme: Theme) {
  for (const [key, color] of Object.entries(themeColors[theme]))
    mats[key as keyof ThemeMaterials].color.set(color);
}

/** A shadow-casting box added to `parent`. */
export function box(
  size: [number, number, number],
  mat: THREE.Material,
  pos: [number, number, number],
  parent: THREE.Object3D,
  shadow = true,
) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
  mesh.position.set(...pos);
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/** Base, floor, back and left walls with window strips. */
export function buildRoom(mats: ThemeMaterials, scene: THREE.Object3D) {
  box([36, 0.5, 24], mats.base, [0, -0.26, -0.5], scene, false);
  box([35.4, 0.06, 23.4], mats.floor, [0, 0, -0.5], scene, false);
  box([35.4, 2.6, 0.25], mats.wall, [0, 1.3, -12.1], scene);
  box([0.25, 2.6, 23.4], mats.wall, [-17.6, 1.3, -0.5], scene);
  for (let x = -14; x <= 14; x += 4.5)
    box([2.6, 1.1, 0.06], mats.glass, [x, 1.55, -11.95], scene, false);
  for (let z = -9; z <= 8; z += 4.5)
    box([0.06, 1.1, 2.6], mats.glass, [-17.45, 1.55, z], scene, false);
  const plants: [number, number][] = [
    [-16.4, -10.8],
    [16.4, -10.8],
    [-16.4, 9.6],
    [4.6, -3],
    [-4.6, -3],
    [15.6, 1.2],
    [4.6, 8.4],
    [-4.6, 8.4],
  ];
  for (const [x, z] of plants) plant(mats, scene, x, z);
}

function plant(mats: ThemeMaterials, scene: THREE.Object3D, x: number, z: number) {
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.22, 0.5, 16), mats.pot);
  pot.position.set(x, 0.25, z);
  const leaves = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 0), mats.plant);
  leaves.position.set(x, 0.85, z);
  pot.castShadow = leaves.castShadow = true;
  scene.add(pot, leaves);
}

function roundRect(w: number, d: number, r: number) {
  const s = new THREE.Shape();
  const [x, y] = [-w / 2, -d / 2];
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + d - r);
  s.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  s.lineTo(x + r, y + d);
  s.quadraticCurveTo(x, y + d, x, y + d - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/** A tinted floor tile with an outline, the name painted on the floor, and the zone's furniture. */
export function buildZone(zone: Zone, color: string, mats: ThemeMaterials) {
  const group = new THREE.Group();
  const shape = roundRect(zone.w, zone.d, 0.6);
  const fixed = zone.kind === 'meeting' || zone.kind === 'lounge';
  const tile = new THREE.Mesh(
    new THREE.ShapeGeometry(shape),
    new THREE.MeshStandardMaterial({
      color,
      transparent: true,
      opacity: fixed ? 0.06 : 0.13,
      roughness: 1,
    }),
  );
  tile.rotation.x = -Math.PI / 2;
  tile.position.set(zone.x, 0.035, zone.z);
  tile.receiveShadow = true;
  const points = shape.getPoints(24).map((p) => new THREE.Vector3(p.x, 0.04, -p.y));
  const outline = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(points),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.55 }),
  );
  outline.position.set(zone.x, 0, zone.z);
  group.add(tile, outline);
  if (!fixed) group.add(floorName(zone, color));
  if (zone.kind === 'ceo') {
    box([zone.w, 1.6, 0.06], mats.glass, [zone.x, 0.8, zone.z + zone.d / 2], group, false);
    box([0.06, 1.6, zone.d], mats.glass, [zone.x - zone.w / 2, 0.8, zone.z], group, false);
    box([0.06, 1.6, zone.d], mats.glass, [zone.x + zone.w / 2, 0.8, zone.z], group, false);
  }
  if (zone.kind === 'meeting') meetingTable(zone, mats, group);
  if (zone.kind === 'lounge') {
    box([3.6, 0.45, 1.1], mats.chair, [zone.x, 0.3, zone.z - 1.1], group);
    box([3.6, 0.7, 0.3], mats.chair, [zone.x, 0.75, zone.z - 1.6], group);
    box([1.4, 0.35, 0.8], mats.deskTop, [zone.x, 0.18, zone.z + 0.7], group);
  }
  return group;
}

function meetingTable(zone: Zone, mats: ThemeMaterials, group: THREE.Group) {
  const top = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.1, 40), mats.deskTop);
  top.position.set(zone.x, 0.75, zone.z);
  top.castShadow = top.receiveShadow = true;
  const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.25, 0.72, 16), mats.dark);
  leg.position.set(zone.x, 0.36, zone.z);
  group.add(top, leg);
  for (const [x, z] of stoolSpots(zone)) {
    const stool = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.45, 20), mats.chair);
    stool.position.set(x, 0.23, z);
    stool.castShadow = true;
    group.add(stool);
  }
}

function floorName(zone: Zone, color: string) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.font = '600 52px Geist, Inter, sans-serif';
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    ctx.fillText(zone.name.toUpperCase(), 4, 50);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(4, 0.75),
    new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    }),
  );
  plane.rotation.x = -Math.PI / 2;
  plane.position.set(zone.x - zone.w / 2 + 2.35, 0.05, zone.z + zone.d / 2 - 0.55);
  return plane;
}
