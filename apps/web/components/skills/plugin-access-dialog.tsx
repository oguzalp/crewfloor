'use client';
import { useState } from 'react';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { PluginAccessFields, type PluginAccess } from './plugin-access-fields';
import type { HostPluginRow } from './plugin-format';

/** Replaces the plugin's department and agent grants through `PUT …/access`. */
export function PluginAccessDialog({
  plugin,
  onClose,
}: {
  plugin: HostPluginRow;
  onClose: () => void;
}) {
  const { request } = useWorkspace();
  const [access, setAccess] = useState<PluginAccess>(() => ({
    departmentIds: plugin.access.departments.map((d) => d.departmentId),
    agentIds: plugin.access.agents.map((a) => a.agentId),
  }));
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Access to ${plugin.name}`}
      message="Access saved"
      onSubmit={() => request(`/host-plugins/${plugin.id}/access`, access, 'PUT')}
    >
      <p className="text-sm text-muted">
        {plugin.heavy
          ? 'This plugin runs hooks or MCP servers, so only the departments and agents checked here load it.'
          : 'Grants matter when the plugin is not available to all agents.'}{' '}
        Plugins load in Claude runs only.
      </p>
      <PluginAccessFields access={access} onChange={setAccess} />
    </FormDialog>
  );
}
