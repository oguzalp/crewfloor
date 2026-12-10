import { cn } from '../ui/utils';
import type { RunUsageSummary } from '@crewfloor/shared';
import { label } from '../shell/lib/format';
import { RunUsageTable } from './run-usage-table';

type Row = Record<string, any>;

// Ported from the classic run modal: conversation, timeline, usage, artifacts.
export function RunSections({ events, usage }: { events: Row[]; usage?: RunUsageSummary }) {
  const messages = events.filter((e) => e.type === 'message');
  return (
    <>
      <div className="run-section-title">CONVERSATION</div>
      <div className="conversation">
        {messages.length ? (
          <pre>{messages.map((e) => e.data.text || '').join('')}</pre>
        ) : (
          <p className="subtle">Waiting for the agent’s response…</p>
        )}
      </div>
      <div className="run-section-title">EXECUTION TIMELINE</div>
      <div className="timeline">
        {events
          .filter((e) => ['status', 'tool', 'error', 'session'].includes(e.type))
          .map((e) => (
            <details key={e.id}>
              <summary>
                <span
                  className={cn(
                    'status-dot',
                    e.type === 'status' && e.data.status === 'completed' && 'online',
                  )}
                />
                <span>
                  {e.type === 'status'
                    ? label(e.data.status)
                    : e.data.name || e.data.title || e.data.type || e.type}
                </span>
                <time>{new Date(e.at).toLocaleTimeString()}</time>
              </summary>
              <pre>{JSON.stringify(e.data, null, 2)}</pre>
            </details>
          ))}
      </div>
      <div className="run-section-title">USAGE</div>
      <RunUsageTable usage={usage} />
      <div className="run-section-title">CHANGES & ARTIFACTS</div>
      {events
        .filter((e) => e.type === 'artifact')
        .slice(-1)
        .map((e) => (
          <pre className="diff-block" key={e.id}>
            {e.data.text || 'No diff reported.'}
            {e.data.truncated ? '\n[Output truncated]' : ''}
          </pre>
        ))}
    </>
  );
}
