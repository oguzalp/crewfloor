import { heldBy, type Runtime } from '@crewfloor/shared';
import { Badge } from '../ui/badge';
import { departmentColor } from '../shell/lib/format';
import { readKillSwitch } from '../shell/lib/kill-switch';
import { useWorkspace } from '../shell/workspace';
import { runtimes } from './editor-runtime';
import { KillSwitchControls } from './kill-switch-controls';

type Row = Record<string, any>;
type Column = { key: string; name: string; agents: Row[] };

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

/** Managers first, each followed by its reports, within one column. */
function byReportingLine(agents: Row[]) {
  const ids = new Set(agents.map((a) => a.id));
  const ordered: { agent: Row; depth: number }[] = [];
  const visit = (agent: Row, depth: number) => {
    ordered.push({ agent, depth });
    agents.filter((a) => a.reportsTo === agent.id).forEach((a) => visit(a, depth + 1));
  };
  agents.filter((a) => !a.reportsTo || !ids.has(a.reportsTo)).forEach((a) => visit(a, 0));
  return ordered;
}

export function Avatar({ name, color }: { name: string; color: string }) {
  return (
    <span
      aria-hidden
      className="flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-medium"
      style={{ background: `color-mix(in srgb, ${color} 25%, transparent)`, color }}
    >
      {initials(name)}
    </span>
  );
}

export function OrgChart({
  agents,
  allAgents,
  departments,
  onOpen,
}: {
  agents: Row[];
  /** For "reports to" names, including agents the search filtered out. */
  allAgents: Row[];
  departments: Row[];
  onOpen: (agent: Row) => void;
}) {
  const killSwitch = readKillSwitch(useWorkspace().snapshot.settings);
  const known = new Set(departments.map((d) => d.id));
  const columns: Column[] = departments.map((d) => ({
    key: d.id,
    name: d.name,
    agents: agents.filter((a) => a.departmentId === d.id),
  }));
  const homeless = agents.filter((a) => !a.departmentId || !known.has(a.departmentId));
  if (homeless.length) columns.push({ key: 'none', name: 'No department', agents: homeless });
  return (
    <div className="flex flex-col gap-4 p-3">
      <div className="flex justify-center">
        <div className="flex items-center gap-2 rounded-card border border-line px-4 py-2">
          <Avatar name="You" color="var(--dept-ceo)" />
          <strong className="text-sm">You</strong>
        </div>
      </div>
      <div className="flex gap-3 overflow-x-auto">
        {columns.map((column) => (
          <section
            key={column.key}
            aria-label={column.name}
            className="flex min-w-48 flex-1 flex-col gap-2"
          >
            <div
              className="flex items-center justify-between gap-2 border-b-2 pb-1"
              style={{ borderColor: departmentColor(column.name) }}
            >
              <h4 className="text-xs font-medium uppercase">{column.name}</h4>
              {column.key !== 'none' && (
                <KillSwitchControls scope="department" id={column.key} name={column.name} />
              )}
            </div>
            {byReportingLine(column.agents).map(({ agent, depth }) => {
              const manager = allAgents.find((a) => a.id === agent.reportsTo);
              const elsewhere = manager && manager.departmentId !== agent.departmentId;
              return (
                <button
                  key={agent.id}
                  type="button"
                  onClick={() => onOpen(agent)}
                  style={{ marginLeft: Math.min(depth, 3) * 12 }}
                  className="flex items-center gap-2 rounded-card border border-line bg-panel p-2 text-left hover:border-accent"
                >
                  <Avatar name={agent.name} color={departmentColor(column.name)} />
                  <span className="min-w-0">
                    <strong className="block truncate text-sm">
                      {agent.name}
                      {agent.archivedAt && <span className="ml-1 text-xs text-faint">Retired</span>}
                      {heldBy(killSwitch, {
                        agentId: agent.id,
                        departmentId: agent.departmentId,
                      }) && (
                        <Badge variant="paused" className="ml-1">
                          Paused
                        </Badge>
                      )}
                    </strong>
                    <small className="block truncate text-xs text-muted">{agent.role}</small>
                    <small className="block truncate text-xs text-faint">
                      {runtimes[agent.runtime as Runtime]?.label} · {agent.model || 'default'}
                    </small>
                    {elsewhere && (
                      <small className="block truncate text-xs text-faint">
                        reports to {manager.name}
                      </small>
                    )}
                  </span>
                </button>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
