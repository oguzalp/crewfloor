'use client';
import { useState } from 'react';
import { Puzzle } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Switch as UiSwitch } from '../ui/switch';
import { useWorkspace } from '../shell/workspace';
import { PluginAccessDialog } from './plugin-access-dialog';
import { contentsSummary, usedBy, type HostPluginRow } from './plugin-format';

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

/** Claude Code plugins the host runner found; light ones can be on for every agent (#144). */
export function HostPlugins({ plugins }: { plugins: HostPluginRow[] }) {
  const { snapshot, act, request, loading } = useWorkspace();
  const [access, setAccess] = useState<HostPluginRow | null>(null);
  const installed = snapshot.hostPlugins.some((p) => p.installed);
  const discovery = snapshot.settings.pluginDiscovery as
    { readable: boolean; errors: string[] } | undefined;
  const patch = (p: HostPluginRow, body: Record<string, boolean>, message: string) =>
    void act(() => request(`/host-plugins/${p.id}`, body, 'PATCH'), message);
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
          No Claude Code plugins found. Install one with <code>claude plugin install</code> on the
          runner host; Claude agents pick it up at the next scan.
        </p>
      )}
      {plugins.map((p) => (
        <div key={p.id} data-testid="plugin-row" className="plugin-row">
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
            <small className="block truncate text-xs text-muted">
              {contentsSummary(p.contents)}
            </small>
          </div>
          <span className="plugin-row-used">
            {/* The switch beside it already says All agents. */}
            {!(p.enabled && p.global && !p.heavy) && usedBy(p)}
          </span>
          {!p.heavy && (
            <Switch
              label={`Available to all agents: ${p.name}`}
              text="All agents"
              checked={p.global}
              disabled={loading || !p.enabled}
              onChange={(global) =>
                patch(p, { global }, `${p.name} ${global ? 'on' : 'off'} for all agents`)
              }
            />
          )}
          <Switch
            label={`Enable ${p.name}`}
            text={p.enabled ? 'On' : 'Off'}
            checked={p.enabled}
            disabled={loading}
            onChange={(enabled) =>
              patch(p, { enabled }, `${p.name} ${enabled ? 'enabled' : 'disabled'}`)
            }
          />
          <Button variant="outline" size="sm" onClick={() => setAccess(p)}>
            Access
          </Button>
        </div>
      ))}
      {access && <PluginAccessDialog plugin={access} onClose={() => setAccess(null)} />}
    </section>
  );
}
