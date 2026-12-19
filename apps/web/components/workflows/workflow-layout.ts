import { END, ESCALATE, START, type FlowEdge } from './workflow-edges';

/**
 * #129: the diagram's layout, top to bottom in step order, because order already says where a
 * workflow starts and what counts as going back. An edge to the next node runs straight down;
 * one that skips nodes curves out on the right, one that goes back curves out on the left. Each
 * curve gets its own lane so overlapping spans stay apart.
 */
export const STEP_WIDTH = 240;
export const STEP_HEIGHT = 88;
export const PILL_WIDTH = 132;
export const PILL_HEIGHT = 36;
export const ROW_GAP = 56;
export const LANE_BASE = 40;
export const LANE_GAP = 28;

export type Side = 'down' | 'right' | 'left' | 'escalate';
export type EdgeGeometry = { side: Side; offset: number };
export type NodePosition = { id: string; x: number; y: number; width: number; height: number };

export function layoutWorkflow(stepIds: string[], edges: FlowEdge[]) {
  const column = [START, ...stepIds, END];
  const row = new Map(column.map((id, i) => [id, i]));
  const positions: NodePosition[] = [];
  let y = 0;
  for (const id of column) {
    const pill = id === START || id === END;
    const width = pill ? PILL_WIDTH : STEP_WIDTH;
    const height = pill ? PILL_HEIGHT : STEP_HEIGHT;
    positions.push({ id, x: (STEP_WIDTH - width) / 2, y, width, height });
    y += height + ROW_GAP;
  }

  const geometry = new Map<string, EdgeGeometry>();
  const lanes = { right: [] as [number, number][][], left: [] as [number, number][][] };
  // Shorter spans first, so they sit closest to the column.
  const span = (e: FlowEdge) => Math.abs(row.get(e.target)! - row.get(e.source)!);
  const curved = edges
    .filter((e) => e.target !== ESCALATE && row.has(e.source) && row.has(e.target))
    .sort((a, b) => span(a) - span(b) || a.id.localeCompare(b.id));
  for (const e of curved) {
    const from = row.get(e.source)!;
    const to = row.get(e.target)!;
    if (to === from + 1) {
      geometry.set(e.id, { side: 'down', offset: 0 });
      continue;
    }
    const side = to > from ? 'right' : 'left';
    const lane = takeLane(lanes[side], Math.min(from, to), Math.max(from, to));
    geometry.set(e.id, { side, offset: LANE_BASE + lane * LANE_GAP });
  }

  const escalating = edges.filter((e) => e.target === ESCALATE);
  if (escalating.length) {
    const rightLanes = lanes.right.length;
    const x = STEP_WIDTH + LANE_BASE + rightLanes * LANE_GAP + 96;
    const rows = escalating.map((e) => positions[row.get(e.source)!]!);
    const middle = rows.reduce((sum, p) => sum + p.y + p.height / 2, 0) / rows.length;
    positions.push({
      id: ESCALATE,
      x,
      y: Math.round(middle - PILL_HEIGHT / 2),
      width: PILL_WIDTH,
      height: PILL_HEIGHT,
    });
    for (const e of escalating) geometry.set(e.id, { side: 'escalate', offset: 0 });
  }
  return { positions, geometry };
}

/** The first lane whose spans do not overlap [from, to]; a new lane when none is free. */
function takeLane(lanes: [number, number][][], from: number, to: number) {
  let i = lanes.findIndex((spans) => spans.every(([a, b]) => to <= a || from >= b));
  if (i === -1) i = lanes.push([]) - 1;
  lanes[i]!.push([from, to]);
  return i;
}

/**
 * #133: steps with a saved position sit there; Start stays above the first step, End below the
 * lowest step and Person right of the rightmost one, so the pills follow what they connect.
 */
export function placeSaved(
  positions: NodePosition[],
  stepIds: string[],
  saved: Map<string, { x: number; y: number }>,
) {
  if (!saved.size) return positions;
  const placed = positions.map((p) => {
    const at = saved.get(p.id);
    return at ? { ...p, x: at.x, y: at.y } : p;
  });
  const steps = placed.filter((p) => stepIds.includes(p.id));
  if (!steps.length) return placed;
  const first = steps.find((p) => p.id === stepIds[0])!;
  const last = steps.find((p) => p.id === stepIds[stepIds.length - 1])!;
  const bottom = Math.max(...steps.map((p) => p.y + p.height));
  const right = Math.max(...steps.map((p) => p.x + p.width));
  return placed.map((p) => {
    if (p.id === START)
      return { ...p, x: first.x + (first.width - p.width) / 2, y: first.y - p.height - ROW_GAP };
    if (p.id === END) return { ...p, x: last.x + (last.width - p.width) / 2, y: bottom + ROW_GAP };
    if (p.id === ESCALATE) return { ...p, x: Math.max(p.x, right + 96) };
    return p;
  });
}
