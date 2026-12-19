'use client';
import {
  BaseEdge,
  EdgeLabelRenderer,
  Position,
  getBezierPath,
  type Edge,
  type EdgeProps,
} from '@xyflow/react';
import { Plus } from 'lucide-react';
import type { FlowEdge, RouteTone } from './workflow-edges';
import type { EdgeGeometry } from './workflow-layout';

export type RouteEdgeData = {
  flow: FlowEdge;
  geometry: EdgeGeometry;
  onPath: boolean;
  loopLimit: number;
  /** #133: in edit mode, inserts a step on this route. */
  onInsert?: () => void;
};

export const TONE: Record<RouteTone, string> = {
  success: 'var(--status-done)',
  failed: 'var(--status-stopped)',
  blocked: 'var(--status-waiting)',
  neutral: 'var(--faint)',
};

const ANCHOR: Record<EdgeGeometry['side'], string> = {
  down: '-50%',
  escalate: '-50%',
  left: 'calc(-100% + 8px)',
  right: '-8px',
};

function routePath(sx: number, sy: number, tx: number, ty: number, geometry: EdgeGeometry) {
  if (geometry.side === 'right' || geometry.side === 'left') {
    const dir = geometry.side === 'right' ? 1 : -1;
    const cx = (dir > 0 ? Math.max(sx, tx) : Math.min(sx, tx)) + dir * geometry.offset * 1.35;
    return {
      path: `M ${sx} ${sy} C ${cx} ${sy}, ${cx} ${ty}, ${tx} ${ty}`,
      x: (sx + 6 * cx + tx) / 8,
      y: (sy + ty) / 2,
    };
  }
  const side = geometry.side === 'escalate';
  const [path, x, y] = getBezierPath({
    sourceX: sx,
    sourceY: sy,
    targetX: tx,
    targetY: ty,
    sourcePosition: side ? Position.Right : Position.Bottom,
    targetPosition: side ? Position.Left : Position.Top,
  });
  return { path, x, y };
}

/** #129: straight down to the next node; out on the right to skip ahead, on the left to go back. */
export function RouteEdge(props: EdgeProps<Edge<RouteEdgeData>>) {
  const { flow, geometry, onPath, loopLimit, onInsert } = props.data!;
  const { path, x, y } = routePath(
    props.sourceX,
    props.sourceY,
    props.targetX,
    props.targetY,
    geometry,
  );
  const color = props.selected || onPath ? 'var(--accent)' : TONE[flow.tone];
  const text = [...flow.labels, ...(flow.loop ? [`loop ≤ ${loopLimit}`] : [])].join(' · ');
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        markerEnd={props.markerEnd}
        interactionWidth={onInsert ? 16 : 0}
        style={{
          stroke: color,
          strokeWidth: props.selected ? 3 : onPath ? 2.5 : 1.5,
          strokeDasharray: flow.loop ? '6 4' : undefined,
        }}
      />
      {(text || onInsert) && (
        <EdgeLabelRenderer>
          <span
            className="flow-edge-tools nodrag nopan"
            // A label on a side curve sits outside it, so it never covers a step.
            style={{
              transform: `translate(${ANCHOR[geometry.side]}, -50%) translate(${x}px, ${y}px)`,
            }}
          >
            {text && <span className={`flow-edge-label flow-tone-${flow.tone}`}>{text}</span>}
            {onInsert && (
              <button
                type="button"
                className="flow-edge-insert"
                aria-label={`Insert a step on ${text || 'this route'}`}
                onClick={onInsert}
              >
                <Plus size={12} />
              </button>
            )}
          </span>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
