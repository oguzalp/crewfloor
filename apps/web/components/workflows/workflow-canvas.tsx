'use client';
import '@xyflow/react/dist/style.css';
import { useEffect, useMemo, useState } from 'react';
import {
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  type EdgeChange,
  type NodeChange,
  useReactFlow,
} from '@xyflow/react';
import type { FlowEdge } from './workflow-edges';
import { canvasModel, type CanvasPath, type CanvasStep } from './workflow-canvas-model';
import { nodeTypes } from './workflow-node';
import { RouteEdge } from './workflow-route-edge';
import { cn } from '../ui/utils';

export type { CanvasStep } from './workflow-canvas-model';
type At = { x: number; y: number };
/** #133: what the editor does with the canvas gestures. */
export type CanvasEditing = {
  onConnect: (source: string, slot: string, target: string) => void;
  onConnectToPane: (source: string, slot: string, at: At) => void;
  onReconnect: (edgeId: string, target: string) => void;
  onDeleteEdges: (edgeIds: string[]) => void;
  onMove: (stepId: string, at: At) => void;
  onDropKind: (kind: string, at: At) => void;
  onInsert: (edgeId: string) => void;
};
export const DRAG_KIND = 'application/x-crewfloor-step';

const edgeTypes = { route: RouteEdge };
// Side curves and their labels reach past the steps, so the sides get room in pixels.
const fitOptions = {
  padding: { top: '40px', bottom: '40px', left: '120px', right: '120px' },
  minZoom: 0.7,
  maxZoom: 1,
} as const;
const snap = (at: At) => ({ x: Math.round(at.x / 8) * 8, y: Math.round(at.y / 8) * 8 });

/** Fits again when the steps change or the side panel narrows or widens the canvas. */
function FitOnChange({ signature }: { signature: string }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    const timer = setTimeout(() => void fitView(fitOptions), 60);
    return () => clearTimeout(timer);
  }, [signature, fitView]);
  return null;
}

type Props = {
  steps: CanvasStep[];
  edges: FlowEdge[];
  path: CanvasPath;
  loopLimit: number;
  selected: string | null;
  onOpen: (stepId: string) => void;
  edit?: CanvasEditing;
};

/** #129: the diagram of one workflow; with `edit` (#133) its steps and routes can be changed. */
export function WorkflowCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

function CanvasInner(props: Props) {
  const { steps, edges: flowEdges, path, loopLimit, selected, onOpen, edit } = props;
  const { screenToFlowPosition } = useReactFlow();
  const model = useMemo(
    () =>
      canvasModel({
        steps,
        edges: flowEdges,
        path,
        loopLimit,
        selected,
        onOpen,
        editing: !!edit,
        onInsert: edit?.onInsert,
        onMove: edit?.onMove,
      }),
    [steps, flowEdges, path, loopLimit, selected, onOpen, edit],
  );
  // A dragged node follows the pointer here; the draft gets its place on drag stop.
  const [dragged, setDragged] = useState<Record<string, At>>({});
  const nodes = useMemo(
    () => model.nodes.map((n) => (dragged[n.id] ? { ...n, position: dragged[n.id]! } : n)),
    [model.nodes, dragged],
  );
  const onNodesChange = (changes: NodeChange[]) => {
    const moved = changes.flatMap((c) => (c.type === 'position' && c.position ? [c] : []));
    if (moved.length)
      setDragged((d) => ({ ...d, ...Object.fromEntries(moved.map((c) => [c.id, c.position!])) }));
  };
  // Edges are controlled too: a click selects one, so Delete or Backspace removes its routes.
  const [picked, setPicked] = useState<string[]>([]);
  const edges = useMemo(
    () => model.edges.map((e) => (picked.includes(e.id) ? { ...e, selected: true } : e)),
    [model.edges, picked],
  );
  const onEdgesChange = (changes: EdgeChange[]) =>
    setPicked((p) =>
      changes.reduce(
        (acc, c) =>
          c.type !== 'select' ? acc : c.selected ? [...acc, c.id] : acc.filter((id) => id !== c.id),
        p,
      ),
    );
  const flowAt = (e: { clientX: number; clientY: number }) =>
    snap(screenToFlowPosition({ x: e.clientX, y: e.clientY }));

  return (
    <div
      className={cn('flow-canvas', edit && 'flow-editing')}
      role="figure"
      aria-label="Workflow diagram"
      onDragOver={(e) => {
        if (edit && e.dataTransfer.types.includes(DRAG_KIND)) e.preventDefault();
      }}
      onDrop={(e) => {
        const kind = e.dataTransfer.getData(DRAG_KIND);
        if (!edit || !kind) return;
        e.preventDefault();
        edit.onDropKind(kind, flowAt(e));
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onEdgesChange={onEdgesChange}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeDragStop={(_, node) => {
          edit?.onMove(node.id, snap(node.position));
          setDragged(({ [node.id]: _gone, ...rest }) => rest);
        }}
        onConnect={(c) => {
          const slot = c.sourceHandle?.replace(/^slot:/, '');
          if (edit && slot) edit.onConnect(c.source, slot, c.target);
        }}
        onConnectEnd={(event, state) => {
          const slot = state.fromHandle?.id?.replace(/^slot:/, '');
          if (!edit || state.isValid || !slot || !state.fromNode || !state.to) return;
          // A click on a handle ends a connection too; only a real drag adds a step.
          if (Math.hypot(state.to.x - state.from!.x, state.to.y - state.from!.y) < 24) return;
          const point = 'changedTouches' in event ? event.changedTouches[0]! : event;
          edit.onConnectToPane(state.fromNode.id, slot, flowAt(point));
        }}
        onReconnect={(old, c) => edit?.onReconnect(old.id, c.target)}
        onEdgesDelete={(gone) => {
          edit?.onDeleteEdges(gone.map((e) => e.id));
          setPicked([]);
        }}
        fitView
        fitViewOptions={fitOptions}
        minZoom={0.2}
        maxZoom={1.5}
        nodesConnectable={!!edit}
        nodesDraggable={!!edit}
        elementsSelectable={!!edit}
        edgesReconnectable={!!edit}
        connectionRadius={36}
        deleteKeyCode={edit ? ['Delete', 'Backspace'] : null}
        proOptions={{ hideAttribution: true }}
      >
        <FitOnChange signature={`${model.nodes.length}:${selected !== null}:${!!edit}`} />
        <Background gap={24} size={1} />
        <Controls showInteractive={false} position="bottom-right" />
      </ReactFlow>
    </div>
  );
}
