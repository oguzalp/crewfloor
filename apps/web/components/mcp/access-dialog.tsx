'use client';
import { useState } from 'react';
import { Chips } from '../agents/editor-field';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { formatTools, parseTools, toggleTool, type McpServerRow } from './mcp-format';

// id → comma-separated tools text ('' = all tools) for each checked department or agent.
type Chosen = Record<string, string>;
const chosenOf = (grants: { id: string; tools: string[] | null }[]): Chosen =>
  Object.fromEntries(grants.map((g) => [g.id, formatTools(g.tools)]));

function Choices({
  legend,
  options,
  chosen,
  onChange,
  tools,
}: {
  legend: string;
  options: { id: string; name: string }[];
  chosen: Chosen;
  onChange: (next: Chosen) => void;
  tools: string[];
}) {
  const toggle = (id: string) => {
    const { [id]: removed, ...rest } = chosen;
    onChange(removed === undefined ? { ...chosen, [id]: '' } : rest);
  };
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
      <legend className="mb-2 text-label font-medium">{legend}</legend>
      {!options.length && <p className="text-sm text-faint">None yet.</p>}
      {options.map((o) => (
        <div key={o.id} className="flex items-center gap-3">
          {/* A shrink-to-fit label keeps the global `input { width: 100% }` off the checkbox. */}
          <div className="w-40 shrink-0">
            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-3.5 accent-accent"
                checked={o.id in chosen}
                onChange={() => toggle(o.id)}
              />
              {o.name}
            </label>
          </div>
          {o.id in chosen && (
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <input
                aria-label={`Tools for ${o.name}`}
                className="font-mono"
                value={chosen[o.id]}
                placeholder="All tools"
                spellCheck={false}
                onChange={(e) => onChange({ ...chosen, [o.id]: e.target.value })}
              />
              {/* Tool names from the last successful health check. */}
              {tools.length > 0 && (
                <Chips
                  label={`Tools for ${o.name}`}
                  options={tools.map((tool) => ({ value: tool, label: tool }))}
                  chosen={parseTools(chosen[o.id]) ?? []}
                  onToggle={(tool) =>
                    onChange({ ...chosen, [o.id]: toggleTool(chosen[o.id], tool) })
                  }
                />
              )}
            </div>
          )}
        </div>
      ))}
    </fieldset>
  );
}

/** Replaces the server's department and agent grants through `PUT …/access`. */
export function AccessDialog({ server, onClose }: { server: McpServerRow; onClose: () => void }) {
  const { snapshot, request } = useWorkspace();
  const [departments, setDepartments] = useState(() =>
    chosenOf(server.access.departments.map((g) => ({ ...g, id: g.departmentId }))),
  );
  const [agents, setAgents] = useState(() =>
    chosenOf(server.access.agents.map((g) => ({ ...g, id: g.agentId }))),
  );
  const submit = () =>
    request(
      `/mcp-servers/${server.id}/access`,
      {
        departments: Object.entries(departments).map(([departmentId, tools]) => ({
          departmentId,
          tools: parseTools(tools),
        })),
        agents: Object.entries(agents).map(([agentId, tools]) => ({
          agentId,
          tools: parseTools(tools),
        })),
      },
      'PUT',
    );
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Access to ${server.name}`}
      message="Access saved"
      onSubmit={submit}
    >
      <p className="text-sm text-muted">
        An agent may use this server when it or its department is checked. Leave tools empty for all
        tools, or list tool names separated by commas.
      </p>
      <Choices
        legend="Departments"
        options={snapshot.departments.map((d) => ({ id: d.id, name: d.name }))}
        chosen={departments}
        onChange={setDepartments}
        tools={server.tools ?? []}
      />
      <Choices
        legend="Agents"
        options={snapshot.agents
          .filter((a) => !a.archivedAt)
          .map((a) => ({ id: a.id, name: a.name }))}
        chosen={agents}
        onChange={setAgents}
        tools={server.tools ?? []}
      />
    </FormDialog>
  );
}
