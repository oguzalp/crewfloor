'use client';
import type { McpCatalog } from '@crewfloor/shared';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { useWorkspace } from '../shell/workspace';
import { transportSummary } from './mcp-format';

const sourceLabel = {
  'claude-user': 'Claude user',
  'claude-project': 'Claude project',
  'codex-user': 'Codex',
};

/** The last discovery the runner posted; each import is an editable copy holding refs only. */
export function DiscoveredList({ registered }: { registered: string[] }) {
  const { snapshot, act, request, loading } = useWorkspace();
  const catalog: McpCatalog | undefined = snapshot.settings.mcpCatalog;
  if (!catalog) return null;
  const importServer = (key: string, name: string) =>
    void act(() => request('/mcp-servers/import', { key }), `${name} imported`);
  return (
    <section className="panel" aria-label="Discovered on this machine">
      <h2 className="border-b border-line px-4 py-3 text-sm font-medium">
        Discovered on this machine
      </h2>
      {!catalog.servers.length && (
        <p className="px-4 py-3 text-sm text-muted">
          No MCP servers found in Claude or Codex configs.
        </p>
      )}
      {catalog.servers.map((entry) => {
        const exists = registered.includes(entry.server.name);
        return (
          <div
            key={entry.key}
            data-testid="mcp-discovered"
            className="flex items-center gap-4 border-b border-line px-4 py-3 last:border-b-0"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-medium">{entry.server.name}</span>
                {entry.needsReview && (
                  <Badge variant="waiting" title="A literal value was replaced by an env var name">
                    review refs
                  </Badge>
                )}
              </div>
              <small className="block truncate text-xs text-muted" title={entry.origin}>
                {sourceLabel[entry.source]} · {transportSummary(entry.server)}
              </small>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={exists || loading}
              title={exists ? 'A server with this name exists' : undefined}
              onClick={() => importServer(entry.key, entry.server.name)}
            >
              {exists ? 'In registry' : 'Import'}
            </Button>
          </div>
        );
      })}
      {catalog.errors.map((error) => (
        <p key={error} className="px-4 py-2 text-xs text-status-stopped">
          {error}
        </p>
      ))}
    </section>
  );
}
