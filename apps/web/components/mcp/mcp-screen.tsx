'use client';
import { useState } from 'react';
import { Plug, Plus, Search } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Switch } from '../ui/switch';
import { Empty } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { AccessDialog } from './access-dialog';
import { McpDrawer } from './mcp-drawer';
import { DiscoveredList } from './discovered-list';
import {
  accessSummary,
  healthDot,
  healthLabel,
  missingRefs,
  needsSetup,
  transportSummary,
  type McpServerRow,
} from './mcp-format';

/** DESIGN "MCP connections": the server registry and who may use each server. */
export function McpScreen() {
  const { snapshot, act, request, loading } = useWorkspace();
  const servers = snapshot.mcpServers as McpServerRow[];
  // undefined: drawer closed; null: a new server.
  const [editing, setEditing] = useState<McpServerRow | null | undefined>(undefined);
  const [access, setAccess] = useState<McpServerRow | null>(null);
  const setEnabled = (s: McpServerRow, enabled: boolean) =>
    void act(
      () => request(`/mcp-servers/${s.id}`, { enabled }, 'PATCH'),
      `${s.name} ${enabled ? 'enabled' : 'disabled'}`,
    );
  const check = (s: McpServerRow) =>
    void act(
      () => request(`/mcp-servers/${s.id}/check`, {}),
      `Checking ${s.name} on the host runner`,
    );
  const discover = () =>
    void act(() => request('/mcp-servers/discover', {}), 'Discovery queued on the host runner');
  const onHost: Record<string, boolean> | undefined = snapshot.settings.runner?.connections;

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-medium">MCP connections</h1>
          <p className="text-sm text-muted">
            Server registry, credential references, and which departments or agents may use each
            one.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={discover} disabled={loading}>
            <Search size={14} /> Discover from this machine
          </Button>
          <Button onClick={() => setEditing(null)}>
            <Plus size={14} /> MCP server
          </Button>
        </div>
      </div>
      <section className="panel">
        {servers.length ? (
          servers.map((s) => {
            const setup = needsSetup(s);
            const missing = missingRefs(s, onHost);
            return (
              <div
                key={s.id}
                data-testid="mcp-row"
                className="flex items-center gap-4 border-b border-line px-4 py-3 last:border-b-0"
              >
                <span
                  role="img"
                  aria-label={`Health: ${healthLabel[s.health]}`}
                  title={healthLabel[s.health]}
                  className={`size-2 shrink-0 rounded-full ${healthDot[s.health]}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <button
                      className="font-mono text-sm font-medium hover:underline"
                      onClick={() => setEditing(s)}
                    >
                      {s.name}
                    </button>
                    {setup && <Badge variant="waiting">needs setup</Badge>}
                  </div>
                  <small className="block truncate text-xs text-muted">{transportSummary(s)}</small>
                  {missing.length > 0 && (
                    <small className="block text-xs text-status-waiting">
                      Env var missing on this host: {missing.join(', ')}
                    </small>
                  )}
                  {s.health === 'error' && s.lastError && (
                    <small
                      role="alert"
                      className="block truncate text-xs text-status-stopped"
                      title={s.lastError}
                    >
                      {s.lastError}
                    </small>
                  )}
                </div>
                <span className="max-w-[40%] truncate text-sm text-muted">
                  {accessSummary(s.access)}
                </span>
                <span
                  className="flex shrink-0 items-center gap-2 text-sm text-muted"
                  title={setup ? 'Finish setup before changing this' : undefined}
                >
                  {s.enabled ? 'On' : 'Off'}
                  <Switch
                    aria-label={`Enable ${s.name}`}
                    checked={s.enabled}
                    disabled={setup || loading}
                    onChange={(on) => setEnabled(s, on)}
                  />
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={setup || loading}
                  title={setup ? 'Finish setup before checking' : undefined}
                  onClick={() => check(s)}
                >
                  Check
                </Button>
                <Button variant="outline" size="sm" onClick={() => setAccess(s)}>
                  Access
                </Button>
              </div>
            );
          })
        ) : (
          <Empty
            icon={Plug}
            title="No MCP servers yet"
            description="Add one or discover them from this machine. Agents only get the servers you grant here or in the agent editor."
          />
        )}
      </section>
      <DiscoveredList registered={servers.map((s) => s.name)} />
      {editing !== undefined && (
        <McpDrawer
          key={editing?.id ?? 'new'}
          server={editing}
          onClose={() => setEditing(undefined)}
        />
      )}
      {access && <AccessDialog server={access} onClose={() => setAccess(null)} />}
    </div>
  );
}
