'use client';
import { formatTime } from '../../lib/format-date';
import { useState } from 'react';
import { cn } from '../ui/utils';
import { label } from '../shell/lib/format';

type Row = Record<string, any>;
const SHOWN = ['status', 'tool', 'error', 'session'];

/** The events as the runtime sent them, for finding out why something went wrong. */
export function TechnicalLog({ events }: { events: Row[] }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="technical-log" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Technical log</summary>
      {open && (
        <div className="timeline">
          {events
            .filter((e) => SHOWN.includes(e.type))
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
                  <time>{formatTime(e.at)}</time>
                </summary>
                <pre>{JSON.stringify(e.data, null, 2)}</pre>
              </details>
            ))}
        </div>
      )}
    </details>
  );
}
