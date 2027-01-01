'use client';
import { formatDateTime } from '../../lib/format-date';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { ScheduleDelivery } from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';
import { deliveryLabels } from './webhook-model';

/** The last 20 messages and what came of each. It follows the workspace's own refresh. */
export function WebhookMessages({ schedule }: { schedule: { id: string } }) {
  const { request, now } = useWorkspace();
  const [rows, setRows] = useState<ScheduleDelivery[] | null>(null);
  const [failed, setFailed] = useState('');
  useEffect(() => {
    let current = true;
    request(`/schedules/${schedule.id}/deliveries`).then(
      (found) => {
        if (!current) return;
        setRows(found);
        setFailed('');
      },
      (e: Error) => current && setFailed(e.message),
    );
    return () => {
      current = false;
    };
  }, [request, schedule.id, now]);
  return (
    <section aria-label="Last messages" className="flex flex-col gap-1">
      <strong className="text-sm">Last messages</strong>
      {failed && <p className="error-text">Could not load them: {failed}</p>}
      {rows?.length === 0 && <small className="subtle">No message yet.</small>}
      <ul className="flex max-h-40 flex-col gap-1 overflow-auto text-sm">
        {rows?.map((d) => (
          <li key={d.id} className="flex items-baseline gap-2">
            <time className="shrink-0 text-xs text-muted" dateTime={d.receivedAt}>
              {formatDateTime(d.receivedAt)}
            </time>
            <span>
              {d.runId ? (
                <Link className="text-accent underline" href={`/runs/${d.runId}`}>
                  {deliveryLabels[d.state]}
                </Link>
              ) : (
                deliveryLabels[d.state]
              )}
              {d.repeats > 0 && (
                <span className="text-muted"> · sent {d.repeats} more time(s), ignored</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
