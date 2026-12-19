import { MarkerType, type Edge, type Node } from '@xyflow/react';
import { END, START, type FlowEdge } from './workflow-edges';
import { layoutWorkflow, placeSaved, type EdgeGeometry } from './workflow-layout';
import type { PillNodeData, StepNodeData } from './workflow-node';
import { TONE, type RouteEdgeData } from './workflow-route-edge';

/** What the canvas needs per step; the screen fills in names, badges and the overlay. */
export type CanvasStep = Omit<StepNodeData, 'onOpen' | 'selected' | 'edit'> & {
  id: string;
  edit?: Omit<NonNullable<StepNodeData['edit']>, 'onNudge'>;
  canvas?: { x: number; y: number } | null;
};
export type CanvasPath = { nodes: Set<string>; edges: Set<string> };

const HANDLES: Record<EdgeGeometry['side'], [string, string]> = {
  down: ['out', 'in'],
  right: ['right-out', 'right-in'],
  left: ['left-out', 'left-in'],
  escalate: ['right-out', 'left-in'],
};

/** #129/#133: React Flow nodes and edges for the layout, the overlay and edit mode. */
export function canvasModel(props: {
  steps: CanvasStep[];
  edges: FlowEdge[];
  path: CanvasPath;
  loopLimit: number;
  selected: string | null;
  onOpen: (stepId: string) => void;
  editing: boolean;
  onInsert?: (edgeId: string) => void;
  onMove?: (stepId: string, at: { x: number; y: number }) => void;
}) {
  const { steps, path, selected, editing } = props;
  const ids = steps.map((s) => s.id);
  const layout = layoutWorkflow(ids, props.edges);
  const saved = new Map(steps.flatMap((s) => (s.canvas ? [[s.id, s.canvas] as const] : [])));
  const byId = new Map(steps.map((s) => [s.id, s]));
  const nodes: Node[] = placeSaved(layout.positions, ids, saved).map((p) => {
    const step = byId.get(p.id);
    const base = {
      id: p.id,
      position: { x: p.x, y: p.y },
      width: p.width,
      height: p.height,
      draggable: editing && !!step,
      selectable: false,
      deletable: false,
    };
    if (!step) {
      const kind = p.id === START ? 'start' : p.id === END ? 'end' : 'escalate';
      const data: PillNodeData = { kind, visited: path.nodes.has(p.id), editing };
      return { ...base, type: 'pill', data };
    }
    const move = props.onMove;
    const data: StepNodeData = {
      ...step,
      selected: selected === step.id,
      onOpen: () => props.onOpen(step.id),
      // Arrow keys move a step from where it is drawn now, saved or computed.
      edit: step.edit &&
        move && {
          ...step.edit,
          onNudge: (dx, dy) => move(step.id, { x: p.x + dx, y: p.y + dy }),
        },
    };
    return { ...base, type: 'step', data };
  });
  const edges: Edge<RouteEdgeData>[] = props.edges.map((flow) => {
    const geometry = layout.geometry.get(flow.id) ?? { side: 'down', offset: 0 };
    const onPath = path.edges.has(flow.id);
    const [sourceHandle, targetHandle] = HANDLES[geometry.side];
    const insert = props.onInsert;
    return {
      id: flow.id,
      source: flow.source,
      target: flow.target,
      sourceHandle,
      targetHandle,
      type: 'route',
      zIndex: onPath ? 1 : 0,
      selectable: editing,
      deletable: editing && flow.source !== START,
      reconnectable: editing && flow.source !== START ? 'target' : false,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 16,
        height: 16,
        color: onPath ? 'var(--accent)' : TONE[flow.tone],
      },
      data: {
        flow,
        geometry,
        onPath,
        loopLimit: props.loopLimit,
        onInsert: insert && (() => insert(flow.id)),
      },
    };
  });
  return { nodes, edges };
}
