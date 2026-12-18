'use client';
import '@xyflow/react/dist/style.css';
import { useEffect, useMemo } from 'react';
import {
  Background,
  BaseEdge,
  Controls,
  EdgeLabelRenderer,
  MarkerType,
  ReactFlow,
  getBezierPath,
  Position,
  type Edge,
  type EdgeProps,
  type Node,
  useReactFlow,
} from '@xyflow/react';
import { END, START, type FlowEdge, type RouteTone } from './workflow-edges';
import { layoutWorkflow, type EdgeGeometry } from './workflow-layout';
import { nodeTypes, type PillNodeData, type StepNodeData } from './workflow-node';

/** What the canvas needs per step; the screen fills in names, badges and the overlay. */
export type CanvasStep = Omit<StepNodeData, 'onOpen' | 'selected'> & { id: string };
type EdgeData = { flow: FlowEdge; geometry: EdgeGeometry; onPath: boolean; loopLimit: number };

const TONE: Record<RouteTone, string> = {
  success: 'var(--status-done)',
  failed: 'var(--status-stopped)',
  blocked: 'var(--status-waiting)',
  neutral: 'var(--faint)',
};

/** Straight down to the next node; out on the right to skip ahead, out on the left to go back. */
function RouteEdge(props: EdgeProps<Edge<EdgeData>>) {
  const { sourceX: sx, sourceY: sy, targetX: tx, targetY: ty, data, markerEnd } = props;
  const { flow, geometry, onPath, loopLimit } = data!;
  let path: string;
  let labelX: number;
  let labelY: number;
  if (geometry.side === 'right' || geometry.side === 'left') {
    const dir = geometry.side === 'right' ? 1 : -1;
    const cx = (dir > 0 ? Math.max(sx, tx) : Math.min(sx, tx)) + dir * geometry.offset * 1.35;
    path = `M ${sx} ${sy} C ${cx} ${sy}, ${cx} ${ty}, ${tx} ${ty}`;
    labelX = (sx + 6 * cx + tx) / 8;
    labelY = (sy + ty) / 2;
  } else {
    const [bezier, x, y] = getBezierPath({
      sourceX: sx,
      sourceY: sy,
      targetX: tx,
      targetY: ty,
      sourcePosition: geometry.side === 'escalate' ? Position.Right : Position.Bottom,
      targetPosition: geometry.side === 'escalate' ? Position.Left : Position.Top,
    });
    path = bezier;
    labelX = x;
    labelY = y;
  }
  const color = onPath ? 'var(--accent)' : TONE[flow.tone];
  const text = [...flow.labels, ...(flow.loop ? [`loop ≤ ${loopLimit}`] : [])].join(' · ');
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        markerEnd={markerEnd}
        style={{
          stroke: color,
          strokeWidth: onPath ? 2.5 : 1.5,
          strokeDasharray: flow.loop ? '6 4' : undefined,
        }}
      />
      {text && (
        <EdgeLabelRenderer>
          <span
            className={`flow-edge-label flow-tone-${flow.tone}`}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
          >
            {text}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const edgeTypes = { route: RouteEdge };
const fitOptions = { padding: 0.12, maxZoom: 1 };

/** Fits again when the steps change or the details panel narrows or widens the canvas. */
function FitOnChange({ signature }: { signature: string }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    const timer = setTimeout(() => void fitView(fitOptions), 60);
    return () => clearTimeout(timer);
  }, [signature, fitView]);
  return null;
}
const HANDLES: Record<EdgeGeometry['side'], [string, string]> = {
  down: ['out', 'in'],
  right: ['right-out', 'right-in'],
  left: ['left-out', 'left-in'],
  escalate: ['right-out', 'left-in'],
};

/** #129: the read-only diagram of one workflow, with an instance's path when one is chosen. */
export function WorkflowCanvas(props: {
  steps: CanvasStep[];
  edges: FlowEdge[];
  path: { nodes: Set<string>; edges: Set<string> };
  loopLimit: number;
  selected: string | null;
  onOpen: (stepId: string) => void;
}) {
  const { steps, edges: flowEdges, path, loopLimit, selected, onOpen } = props;
  const { nodes, edges } = useMemo(() => {
    const layout = layoutWorkflow(
      steps.map((s) => s.id),
      flowEdges,
    );
    const byId = new Map(steps.map((s) => [s.id, s]));
    const nodes: Node[] = layout.positions.map((p) => {
      const step = byId.get(p.id);
      const base = {
        id: p.id,
        position: { x: p.x, y: p.y },
        width: p.width,
        height: p.height,
        draggable: false,
        selectable: false,
      };
      if (!step) {
        const kind = p.id === START ? 'start' : p.id === END ? 'end' : 'escalate';
        const data: PillNodeData = { kind, visited: path.nodes.has(p.id) };
        return { ...base, type: 'pill', data };
      }
      const data: StepNodeData = {
        ...step,
        selected: selected === step.id,
        onOpen: () => onOpen(step.id),
      };
      return { ...base, type: 'step', data };
    });
    const edges: Edge<EdgeData>[] = flowEdges.map((flow) => {
      const geometry = layout.geometry.get(flow.id) ?? { side: 'down', offset: 0 };
      const onPath = path.edges.has(flow.id);
      const [sourceHandle, targetHandle] = HANDLES[geometry.side];
      return {
        id: flow.id,
        source: flow.source,
        target: flow.target,
        sourceHandle,
        targetHandle,
        type: 'route',
        zIndex: onPath ? 1 : 0,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 16,
          height: 16,
          color: onPath ? 'var(--accent)' : TONE[flow.tone],
        },
        data: { flow, geometry, onPath, loopLimit },
      };
    });
    return { nodes, edges };
  }, [steps, flowEdges, path, loopLimit, selected, onOpen]);

  return (
    <div className="flow-canvas" role="figure" aria-label="Workflow diagram">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        fitView
        fitViewOptions={fitOptions}
        minZoom={0.2}
        maxZoom={1.5}
        nodesConnectable={false}
        elementsSelectable={false}
        proOptions={{ hideAttribution: true }}
      >
        <FitOnChange signature={`${steps.map((s) => s.id).join()}:${selected !== null}`} />
        <Background gap={24} size={1} />
        <Controls showInteractive={false} position="bottom-right" />
      </ReactFlow>
    </div>
  );
}
