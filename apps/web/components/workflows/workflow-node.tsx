'use client';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { Bot, CircleStop, GitBranch, GitMerge, Play, UserRound, Users } from 'lucide-react';
import { cn } from '../ui/utils';

/**
 * #129: diagram nodes. Every node has the same six handles: in at the top, out at the bottom, and
 * an in and an out on each side for the curves that skip ahead (right) or go back (left).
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
};
export type PillNodeData = { kind: 'start' | 'end' | 'escalate'; visited: boolean };

const KIND_ICON = { agent: Bot, role: Users, merge_gate: GitMerge, branch: GitBranch } as const;
const KIND_LABEL: Record<string, string> = {
  agent: 'Agent',
  role: 'Role',
  merge_gate: 'Merge gate',
  branch: 'Branch',
};

function Handles() {
  return (
    <>
      <Handle id="in" type="target" position={Position.Top} className="flow-handle" />
      <Handle id="out" type="source" position={Position.Bottom} className="flow-handle" />
      <Handle
        id="right-in"
        type="target"
        position={Position.Right}
        className="flow-handle"
        style={{ top: '30%' }}
      />
      <Handle
        id="right-out"
        type="source"
        position={Position.Right}
        className="flow-handle"
        style={{ top: '70%' }}
      />
      <Handle
        id="left-in"
        type="target"
        position={Position.Left}
        className="flow-handle"
        style={{ top: '30%' }}
      />
      <Handle
        id="left-out"
        type="source"
        position={Position.Left}
        className="flow-handle"
        style={{ top: '70%' }}
      />
    </>
  );
}

export function StepNode({ data, width, height }: NodeProps<Node<StepNodeData>>) {
  const Icon = KIND_ICON[data.kind as keyof typeof KIND_ICON] ?? Bot;
  const state = data.current ? 'current step' : data.visited ? 'visited' : '';
  return (
    <>
      <Handles />
      <button
        type="button"
        onClick={data.onOpen}
        aria-label={`Step ${data.name}, ${KIND_LABEL[data.kind] ?? data.kind}${state ? `, ${state}` : ''}`}
        aria-pressed={data.selected}
        className={cn(
          'flow-node nodrag',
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
      <Handles />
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
