'use client';
import { useState } from 'react';
import { Chips, toggled } from '../agents/editor-field';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import type { HostPluginRow } from './plugin-format';

/** Replaces the plugin's department and agent grants through `PUT …/access`. */
export function PluginAccessDialog({
  plugin,
  onClose,
}: {
  plugin: HostPluginRow;
  onClose: () => void;
}) {
  const { snapshot, request } = useWorkspace();
  const [departmentIds, setDepartmentIds] = useState(() =>
    plugin.access.departments.map((d) => d.departmentId),
  );
  const [agentIds, setAgentIds] = useState(() => plugin.access.agents.map((a) => a.agentId));
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Access to ${plugin.name}`}
      message="Access saved"
      onSubmit={() =>
        request(`/host-plugins/${plugin.id}/access`, { departmentIds, agentIds }, 'PUT')
      }
    >
      <p className="text-sm text-muted">
        {plugin.heavy
          ? 'This plugin runs hooks or MCP servers, so only the departments and agents checked here load it.'
          : 'Grants matter when the plugin is not available to all agents.'}{' '}
        Plugins load in Claude runs only.
      </p>
      <span className="text-label font-medium">Departments</span>
      <Chips
        label="Departments"
        options={snapshot.departments.map((d) => ({ value: d.id, label: d.name }))}
        chosen={departmentIds}
        onToggle={(id) => setDepartmentIds(toggled(departmentIds, id))}
      />
      <span className="text-label font-medium">Agents</span>
      <Chips
        label="Agents"
        options={snapshot.agents
          .filter((a) => !a.archivedAt)
          .map((a) => ({ value: a.id, label: a.name }))}
        chosen={agentIds}
        onToggle={(id) => setAgentIds(toggled(agentIds, id))}
      />
    </FormDialog>
  );
}
