'use client';
import { useState } from 'react';
import { Puzzle } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Switch as UiSwitch } from '../ui/switch';
import { useWorkspace } from '../shell/workspace';
import { PluginAccessDialog } from './plugin-access-dialog';
import { PluginDetail } from './plugin-detail';
import { PluginRemoveDialog } from './plugin-remove-dialog';
import { contentsSummary, newVersion, usedBy, type HostPluginRow } from './plugin-format';

export function Switch({
  label,
  text,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  text: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <span className="flex shrink-0 items-center gap-2 text-sm text-muted">
      {text}
      <UiSwitch aria-label={label} checked={checked} disabled={disabled} onChange={onChange} />
    </span>
  );
}

type RowDialog = 'access' | 'remove' | 'update';
function PluginRow({
  plugin: p,
  onOpen,
}: {
  plugin: HostPluginRow;
  onOpen: (dialog: RowDialog) => void;
}) {
  const { act, request, loading } = useWorkspace();
  const update = newVersion(p);
  const patch = (body: Record<string, boolean>, message: string) =>
    void act(() => request(`/host-plugins/${p.id}`, body, 'PATCH'), message);
  return (
    <div data-testid="plugin-row" className="plugin-row">
      <Puzzle size={16} className="shrink-0 text-muted" />
      <div className="plugin-row-name">
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="font-mono text-sm font-medium">{p.name}</span>
          <small className="text-xs text-muted">
            {p.marketplace}
            {p.version ? ` · v${p.version}` : ''}
          </small>
          <Badge variant={p.heavy ? 'waiting' : 'idle'}>{p.heavy ? 'heavy' : 'light'}</Badge>
        </div>
        <small className="block truncate text-xs text-muted">{contentsSummary(p.contents)}</small>
      </div>
      <span className="plugin-row-used">
        {/* The switch beside it already says All agents. */}
        {!(p.enabled && p.global && !p.heavy) && usedBy(p)}
      </span>
      {update && (
        <Button
          size="sm"
          aria-label={`Update ${p.name} to ${update}`}
          onClick={() => onOpen('update')}
        >
          {/* Some lists use a long commit hash as the version. */}
          {update.length > 12 ? 'Update' : `Update to ${update}`}
        </Button>
      )}
      {!p.heavy && (
        <Switch
          label={`Available to all agents: ${p.name}`}
          text="All agents"
          checked={p.global}
          disabled={loading || !p.enabled}
          onChange={(global) =>
            patch({ global }, `${p.name} ${global ? 'on' : 'off'} for all agents`)
          }
        />
      )}
      <Switch
        label={`Enable ${p.name}`}
        text={p.enabled ? 'On' : 'Off'}
        checked={p.enabled}
        disabled={loading}
        onChange={(enabled) => patch({ enabled }, `${p.name} ${enabled ? 'enabled' : 'disabled'}`)}
      />
      <Button variant="outline" size="sm" onClick={() => onOpen('access')}>
        Access
      </Button>
      <Button
        variant="outline"
        size="sm"
        aria-label={`Remove ${p.name}`}
        onClick={() => onOpen('remove')}
      >
        Remove
      </Button>
    </div>
  );
}

/** Claude Code plugins the host runner found; light ones can be on for every agent (#144). */
export function HostPlugins({ plugins }: { plugins: HostPluginRow[] }) {
  const { snapshot } = useWorkspace();
  const [open, setOpen] = useState<{ dialog: RowDialog; plugin: HostPluginRow } | null>(null);
  const close = () => setOpen(null);
  const installed = snapshot.hostPlugins.some((p) => p.installed);
  const discovery = snapshot.settings.pluginDiscovery as
    { readable: boolean; errors: string[] } | undefined;
  return (
    <section className="panel" aria-label="Host plugins">
      {discovery && !discovery.readable && (
        <p role="alert" className="px-4 py-2 text-sm text-status-stopped">
          Plugins could not be read. Runs continue with the last known list.
        </p>
      )}
      {!!discovery?.errors.length && (
        <ul className="px-4 py-2 text-xs text-muted">
          {discovery.errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      {!installed && (
        <p className="px-4 py-3 text-sm text-faint">
          No plugins yet. Select Install plugin to find one for your Claude agents.
        </p>
      )}
      {plugins.map((p) => (
        <PluginRow key={p.id} plugin={p} onOpen={(dialog) => setOpen({ dialog, plugin: p })} />
      ))}
      {open?.dialog === 'access' && <PluginAccessDialog plugin={open.plugin} onClose={close} />}
      {open?.dialog === 'remove' && <PluginRemoveDialog plugin={open.plugin} onClose={close} />}
      {open?.dialog === 'update' && (
        <PluginDetail
          op="update"
          pluginId={`${open.plugin.name}@${open.plugin.marketplace}`}
          onClose={close}
        />
      )}
    </section>
  );
}
