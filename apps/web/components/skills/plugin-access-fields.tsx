'use client';
import { Chips, toggled } from '../agents/editor-field';
import { useWorkspace } from '../shell/workspace';

export type PluginAccess = { departmentIds: string[]; agentIds: string[] };

/** The departments and agents that load a plugin. */
export function PluginAccessFields({
  access: { departmentIds, agentIds },
  onChange,
}: {
  access: PluginAccess;
  onChange: (access: PluginAccess) => void;
}) {
  const { snapshot } = useWorkspace();
  return (
    <>
      <span className="text-label font-medium">Departments</span>
      <Chips
        label="Departments"
        options={snapshot.departments.map((d) => ({ value: d.id, label: d.name }))}
        chosen={departmentIds}
        onToggle={(id) => onChange({ agentIds, departmentIds: toggled(departmentIds, id) })}
      />
      <span className="text-label font-medium">Agents</span>
      <Chips
        label="Agents"
        options={snapshot.agents
          .filter((a) => !a.archivedAt)
          .map((a) => ({ value: a.id, label: a.name }))}
        chosen={agentIds}
        onToggle={(id) => onChange({ departmentIds, agentIds: toggled(agentIds, id) })}
      />
    </>
  );
}
