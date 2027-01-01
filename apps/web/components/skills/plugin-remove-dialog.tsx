'use client';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { usedBy, type HostPluginRow } from './plugin-format';
import { pluginJob } from './plugin-job';

/** Removes a plugin from the runner machine, after naming who uses it. */
export function PluginRemoveDialog({
  plugin,
  onClose,
}: {
  plugin: HostPluginRow;
  onClose: () => void;
}) {
  const { request } = useWorkspace();
  const pluginId = `${plugin.name}@${plugin.marketplace}`;
  const everyone = plugin.enabled && plugin.global && !plugin.heavy;
  const granted = [...plugin.access.departments, ...plugin.access.agents].length > 0;
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Remove ${plugin.name}`}
      description="This uninstalls the plugin from the runner machine."
      submitLabel={`Remove ${plugin.name}`}
      message={`${plugin.name} is removed from the runner machine.`}
      onSubmit={() => pluginJob(request, { op: 'uninstall', pluginId })}
    >
      <p className="text-sm">
        {everyone ? (
          'All agents can use this plugin now. New runs will not have it.'
        ) : granted && plugin.enabled ? (
          <>
            Used by <strong className="font-medium">{usedBy(plugin)}</strong>. Their new runs will
            not have it.
          </>
        ) : (
          'No agent uses this plugin.'
        )}{' '}
        Runs that are working now keep it until they end.
      </p>
    </FormDialog>
  );
}
