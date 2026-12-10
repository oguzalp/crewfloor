'use client';
import { PanelHeading } from '../shell/common';
import { runnerOnline } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { LocalMonitoringProvider, type MonitoredProvider } from './local-monitoring-provider';

const providers: MonitoredProvider[] = [
  { id: 'claude', name: 'Claude Code', short: 'Claude' },
  { id: 'codex', name: 'Codex', short: 'Codex' },
  { id: 'cursor', name: 'Cursor', short: 'Cursor' },
];

// Ported from the classic Settings "Local agent monitoring" panel; the runner applies changes.
export function LocalMonitoring() {
  const { snapshot, now } = useWorkspace();
  const online = runnerOnline(snapshot.settings.runner, now);
  return (
    <section className="panel scroll-mt-4" id="local-monitoring">
      <PanelHeading title="Local agent monitoring" />
      <div className="policy-list">
        <p>
          Follow Claude Code, Codex, and Cursor started anywhere on this Mac. Projects appear with
          their session automatically.
        </p>
        <p className="subtle">
          Enable installs global hooks and backs up existing settings. Restart sessions and approve
          hook trust in the provider if requested. Progress shows tool activity and response
          boundaries; controls stay in the original app.
        </p>
        <p className="subtle">
          Capture level: Status only keeps event names. Activity also stores prompts, tool input and
          results and final replies, redacted, on this machine. Full transcript also reads the
          Claude Code transcript or the Codex session file for assistant text, thinking, full tool
          output and token usage; Cursor records like Activity. Changes apply to new events.
        </p>
        {providers.map((provider) => (
          <LocalMonitoringProvider key={provider.id} provider={provider} online={online} />
        ))}
        {!online && <p className="subtle">Start the host runner to configure monitoring.</p>}
      </div>
    </section>
  );
}
