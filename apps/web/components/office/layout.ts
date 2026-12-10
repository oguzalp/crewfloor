import { departmentColor } from '../shell/lib/format';

type Row = Record<string, any>;
export type Point = [x: number, z: number];
export type Zone = {
  id: string;
  name: string;
  /** CSS colour (a `--dept-*` token); the scene resolves it. */
  color: string;
  kind: 'department' | 'ceo' | 'meeting' | 'lounge';
  x: number;
  z: number;
  w: number;
  d: number;
};

// DESIGN.md › The 3D office: department slots in the order departments fill them (sorted by `sort`).
const departmentSlots = [
  { x: -10, z: 5, w: 10, d: 6 },
  { x: 0, z: 5, w: 8, d: 6 },
  { x: 10, z: 5, w: 10, d: 6 },
  { x: -10, z: -7, w: 10, d: 5 },
  { x: 10, z: -7, w: 10, d: 5 },
  { x: -10, z: -0.5, w: 10, d: 4 },
];
const shared = 'var(--dept-shared)';
const fixedZones: Zone[] = [
  { id: 'ceo', name: 'CEO Office', color: 'var(--dept-ceo)', kind: 'ceo', x: 0, z: -7, w: 9, d: 5 },
  { id: 'meeting', name: 'Meeting', color: shared, kind: 'meeting', x: 0, z: -0.5, w: 8, d: 4 },
  { id: 'lounge', name: 'Lounge', color: shared, kind: 'lounge', x: 10, z: -0.5, w: 10, d: 4 },
];

/** With no departments, everyone shares one zone so the floor is never empty. */
export const TEAM_ZONE_ID = 'team';

/** Department zones first (sorted by `sort`), then the fixed CEO Office, Meeting and Lounge. */
export function zonesFor(departments: Row[]): Zone[] {
  // shortcut: a 7th+ department gets no zone and its agents sit in the first one; grow the grid when installs need it.
  const rows = departments.length ? departments : [{ id: TEAM_ZONE_ID, name: 'Team', sort: 0 }];
  const ordered = [...rows].sort((a, b) => a.sort - b.sort).slice(0, departmentSlots.length);
  const zones = ordered.map((d, i): Zone => ({
    id: d.id,
    name: d.name,
    color: departmentColor(d.name),
    kind: 'department',
    ...departmentSlots[i],
  }));
  return [...zones, ...fixedZones];
}

// Desk pitch (world units): the prototype's roomy grid first, then tighter ones down to a desk's
// own footprint (about 1.8 × 1.9) when a zone has more agents than the roomy grid seats.
const pitches: [x: number, z: number][] = [
  [3.4, 3.2],
  [2.8, 2.7],
  [2.3, 2.3],
  [2, 2.1],
];

const grid = (zone: Zone, [px, pz]: [number, number]): Point[] => {
  const slots: Point[] = [];
  for (let z = zone.z - zone.d / 2 + 1.5; z <= zone.z + zone.d / 2 - 1.2; z += pz)
    for (let x = zone.x - zone.w / 2 + 1.6; x <= zone.x + zone.w / 2 - 1.2; x += px)
      slots.push([round(x), round(z)]);
  return slots;
};

/**
 * Desk positions inside a zone, row by row (the prototype's free-spot grid). With `needed`, the
 * roomiest grid that seats that many, else the tightest one; agents past it are listed, not drawn.
 */
export function deskSlots(zone: Zone, needed = 0): Point[] {
  let slots: Point[] = [];
  for (const pitch of pitches) {
    slots = grid(zone, pitch);
    if (slots.length >= needed) break;
  }
  return slots;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** The six stools around the Meeting table, where a team sits. */
export const stoolSpots = (zone: Zone): Point[] =>
  Array.from({ length: 6 }, (_, i) => {
    const angle = (i / 6) * Math.PI * 2;
    return [round(zone.x + Math.cos(angle) * 2.1), round(zone.z + Math.sin(angle) * 2.1)];
  });

/** Where a subagent stands relative to its parent's desk (up to three). */
export const subagentOffsets: Point[] = [
  [1.25, -0.2],
  [1.25, 0.9],
  [-1.25, -0.2],
];

/** Guest spots in the Lounge, around the sofa (up to four). */
export const guestSpots: Point[] = [
  [7.4, 0.9],
  [12.6, 0.9],
  [6.4, -0.9],
  [13.6, -0.9],
];
