'use client';
import '@xyflow/react/dist/style.css';
import { useEffect, useMemo } from 'react';
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  useReactFlow,
} from '@xyflow/react';
import { heldBy } from '@crewfloor/shared';
import { Badge } from '../ui/badge';
import { departmentColor } from '../shell/lib/format';
import { readKillSwitch } from '../shell/lib/kill-switch';
import { useWorkspace } from '../shell/workspace';
import { useRuntimeLabel } from './editor-runtime';
import { Avatar } from './org-chart';
import { NODE_HEIGHT, NODE_WIDTH, ROOT_ID, layoutOrg } from './org-layout';

type Row = Record<string, any>;
type CardData = { agent?: Row; department?: string; paused?: boolean; onOpen?: () => void };

function AgentNode({ data }: NodeProps<Node<CardData>>) {
  const { agent, department, paused, onOpen } = data;
  const label = useRuntimeLabel();
  const color = agent ? departmentColor(department ?? '') : 'var(--dept-ceo)';
  return (
    <>
      {agent && <Handle type="target" position={Position.Top} className="org-handle" />}
      <button
        type="button"
        disabled={!agent}
        onClick={onOpen}
        aria-label={agent ? `${agent.name}, ${agent.role || 'agent'}` : 'You'}
        className="org-node nodrag"
        style={{ width: NODE_WIDTH, height: NODE_HEIGHT, borderTopColor: color }}
      >
        <Avatar name={agent?.name ?? 'You'} color={color} />
        <span className="min-w-0 flex-1 text-left">
          <strong className="block truncate text-sm">{agent?.name ?? 'You'}</strong>
          <small className="block truncate text-xs text-muted">
            {agent ? agent.role || 'Agent' : 'Workspace owner'}
          </small>
          {agent && (
            <small className="block truncate text-xs text-faint">
              {department ?? 'No department'} · {label(agent)}
            </small>
          )}
        </span>
        {agent?.archivedAt && <Badge variant="idle">Retired</Badge>}
        {paused && <Badge variant="paused">Paused</Badge>}
      </button>
      <Handle type="source" position={Position.Bottom} className="org-handle" />
    </>
  );
}

const nodeTypes = { agent: AgentNode };
// Readable first: a wide org starts near full size and pans, rather than shrinking to fit.
const fitOptions = { padding: 0.15, minZoom: 0.85, maxZoom: 1 };

/** Re-fits when the shown agents change (a search), not on every snapshot. */
function FitOnChange({ signature }: { signature: string }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    void fitView(fitOptions);
  }, [signature, fitView]);
  return null;
}

/** Reporting-line tree of the workspace (#189): You at the top, managers above their reports. */
export function OrgTree({
  agents,
  departments,
  onOpen,
}: {
  agents: Row[];
  departments: Row[];
  onOpen: (agent: Row) => void;
}) {
  const killSwitch = readKillSwitch(useWorkspace().snapshot.settings);
  const { nodes, edges } = useMemo(() => {
    const byId = new Map(agents.map((a) => [a.id, a]));
    const deptName = new Map(departments.map((d) => [d.id, d.name as string]));
    const layout = layoutOrg(agents.map((a) => ({ id: a.id, reportsTo: a.reportsTo })));
    const nodes: Node<CardData>[] = layout.positions.map((p) => {
      const agent = byId.get(p.id);
      return {
        id: p.id,
        type: 'agent',
        position: { x: p.x, y: p.y },
        // Fixed size: a live update replaces these nodes, and React Flow hides a node it has not measured.
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        draggable: false,
        selectable: false,
        data:
          p.id === ROOT_ID || !agent
            ? {}
            : {
                agent,
                department: deptName.get(agent.departmentId),
                paused: Boolean(
                  heldBy(killSwitch, { agentId: agent.id, departmentId: agent.departmentId }),
                ),
                onOpen: () => onOpen(agent),
              },
      };
    });
    const edges: Edge[] = layout.edges.map((e) => ({ ...e, type: 'smoothstep' }));
    return { nodes, edges };
  }, [agents, departments, killSwitch, onOpen]);

  return (
    <div className="org-tree" role="figure" aria-label="Reporting lines">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={fitOptions}
        minZoom={0.2}
        maxZoom={1.5}
        nodesConnectable={false}
        proOptions={{ hideAttribution: true }}
      >
        <FitOnChange signature={nodes.map((n) => n.id).join()} />
        <Background gap={24} size={1} />
        <Controls showInteractive={false} position="bottom-right" />
      </ReactFlow>
    </div>
  );
}
