'use client';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { Bot, CircleStop, GitBranch, GitMerge, Play, UserRound, Users } from 'lucide-react';
import { cn } from '../ui/utils';

/**
 * #129: diagram nodes. Every node has the same six handles: in at the top, out at the bottom, and
 * an in and an out on each side for the curves that skip ahead (right) or go back (left). In edit
 * mode (#133) a step also has one handle per route it can set.
 */
export type StepNodeData = {
  name: string;
  kind: string;
  subtitle: string;
  badges: string[];
  current: boolean;
  visited: boolean;
  loops: number;
  selected: boolean;
  onOpen: () => void;
  /** #133: edit mode: one output handle per route, a problem to show, and arrow-key moves. */
  edit?: {
    slots: string[];
    warning?: string;
    onNudge: (dx: number, dy: number) => void;
    onDelete: () => void;
  };
};
export type PillNodeData = {
  kind: 'start' | 'end' | 'escalate';
  visited: boolean;
  /** #133: in edit mode Start gets a handle to re-point the start step. */
  editing?: boolean;
};
const KIND_ICON = { agent: Bot, role: Users, merge_gate: GitMerge, branch: GitBranch } as const;
const KIND_LABEL: Record<string, string> = {
  agent: 'Agent',
  role: 'Role',
  merge_gate: 'Merge gate',
  branch: 'Branch',
};

/** The routing handles; in edit mode only the `in` ones take a new connection. */
function Handles({ editing = false }: { editing?: boolean }) {
  const side = (id: string, type: 'source' | 'target', position: Position, top: string) => (
    <Handle
      id={id}
      type={type}
      position={position}
      className="flow-handle"
      isConnectableStart={false}
      isConnectableEnd={editing && type === 'target'}
      style={{ top }}
    />
  );
  return (
    <>
      <Handle
        id="in"
        type="target"
        position={Position.Top}
        className={cn('flow-handle', editing && 'flow-handle-in')}
        isConnectableStart={false}
        isConnectableEnd={editing}
      />
      <Handle
        id="out"
        type="source"
        position={Position.Bottom}
        className="flow-handle"
        isConnectable={false}
      />
      {side('right-in', 'target', Position.Right, '30%')}
      {side('right-out', 'source', Position.Right, '70%')}
      {side('left-in', 'target', Position.Left, '30%')}
      {side('left-out', 'source', Position.Left, '70%')}
    </>
  );
}

const SLOT_LABEL: Record<string, string> = { complete: 'done', handoff: 'hand-off' };
const NUDGE: Record<string, [number, number]> = {
  ArrowUp: [0, -8],
  ArrowDown: [0, 8],
  ArrowLeft: [-8, 0],
  ArrowRight: [8, 0],
};

/** #133: drag from a chip to a step, End or Person to set that route. */
function SlotHandles({ slots }: { slots: string[] }) {
  return (
    <span className="flow-slots" aria-hidden>
      {slots.map((slot) => (
        <span key={slot} className={`flow-slot flow-tone-${toneOf(slot)}`}>
          {SLOT_LABEL[slot] ?? slot}
          <Handle
            id={`slot:${slot}`}
            type="source"
            position={Position.Bottom}
            className="flow-slot-handle"
            isConnectableEnd={false}
          />
        </span>
      ))}
    </span>
  );
}
const toneOf = (slot: string) =>
  ['success', 'pass'].includes(slot)
    ? 'success'
    : ['failed', 'fail'].includes(slot)
      ? 'failed'
      : slot === 'blocked'
        ? 'blocked'
        : 'neutral';

export function StepNode({ data, width, height }: NodeProps<Node<StepNodeData>>) {
  const Icon = KIND_ICON[data.kind as keyof typeof KIND_ICON] ?? Bot;
  const state = data.current ? 'current step' : data.visited ? 'visited' : '';
  const { edit } = data;
  return (
    <>
      <Handles editing={!!edit} />
      <button
        type="button"
        onClick={data.onOpen}
        onKeyDown={(e) => {
          if (edit && (e.key === 'Delete' || e.key === 'Backspace')) {
            e.preventDefault();
            return edit.onDelete();
          }
          const move = edit && NUDGE[e.key];
          if (!move) return;
          e.preventDefault();
          edit.onNudge(...move);
        }}
        title={edit?.warning}
        aria-label={`Step ${data.name}, ${KIND_LABEL[data.kind] ?? data.kind}${state ? `, ${state}` : ''}${edit?.warning ? `, ${edit.warning}` : ''}`}
        aria-pressed={data.selected}
        className={cn(
          'flow-node',
          !edit && 'nodrag',
          edit?.warning && 'flow-warning',
          data.visited && 'flow-visited',
          data.current && 'flow-current',
          data.selected && 'flow-selected',
        )}
        style={{ width, height }}
      >
        <span className="flow-icon" aria-hidden>
          <Icon size={16} />
        </span>
        <span className="min-w-0 flex-1 text-left">
          <strong className="block truncate text-sm">{data.name}</strong>
          <small className="block truncate text-xs opacity-75">{data.subtitle}</small>
          {(data.badges.length > 0 || data.loops > 0) && (
            <span className="mt-1 flex flex-wrap gap-1">
              {data.loops > 0 && <span className="flow-badge">↺ {data.loops}</span>}
              {data.badges.map((b) => (
                <span key={b} className="flow-badge">
                  {b}
                </span>
              ))}
            </span>
          )}
        </span>
      </button>
      {edit && <SlotHandles slots={edit.slots} />}
    </>
  );
}

const PILL = {
  start: { icon: Play, text: 'Start' },
  end: { icon: CircleStop, text: 'End' },
  escalate: { icon: UserRound, text: 'Person' },
} as const;

export function PillNode({ data, width, height }: NodeProps<Node<PillNodeData>>) {
  const { icon: Icon, text } = PILL[data.kind];
  return (
    <>
      <Handles editing={data.editing && data.kind !== 'start'} />
      {data.editing && data.kind === 'start' && <SlotHandles slots={['start']} />}
      <div
        className={cn('flow-pill', data.visited && 'flow-visited', `flow-pill-${data.kind}`)}
        style={{ width, height }}
        title={data.kind === 'escalate' ? 'Escalates to a person (inbox)' : undefined}
      >
        <Icon size={14} aria-hidden /> {text}
      </div>
    </>
  );
}

export const nodeTypes = { step: StepNode, pill: PillNode };
