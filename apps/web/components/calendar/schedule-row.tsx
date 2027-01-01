'use client';
import { formatDateTime } from '../../lib/format-date';
import { Clock3, Webhook, X } from 'lucide-react';
import { Button } from '../ui/button';
import { StatusBadge } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import type { Schedule } from './webhook-address';

/** One schedule in the list; `held` says why the kill switch keeps it from starting. */
export function ScheduleRow({
  schedule: s,
  held,
  onWebhook,
}: {
  schedule: Schedule;
  held: string;
  onWebhook: () => void;
}) {
  const { act, request } = useWorkspace();
  return (
    <div className="schedule-row" id={`schedule-${s.id}`}>
      <span className="schedule-symbol">
        {s.data.kind === 'webhook' ? <Webhook size={20} /> : <Clock3 size={20} />}
      </span>
      <div>
        <h3>
          {s.name}
          {(s.data.taskTemplate || s.confirm) && (
            <span className="subtle">
              {' '}
              · {s.data.taskTemplate ? 'Routine' : 'Webhook'}
              {s.confirm ? ', asks first' : ''}
            </span>
          )}
        </h3>
        <p>
          {s.data.kind === 'webhook'
            ? 'When a message arrives'
            : `${s.data.kind === 'cron' ? s.data.cron : 'One-time'} · ${s.data.timezone}`}
          {s.webhook && s.data.kind !== 'webhook' && ' or when a message arrives'}
        </p>
      </div>
      <div className="schedule-next">
        <small>Next execution</small>
        {!s.enabled && s.disabledReason ? (
          // #15: Crewfloor turned it off; Enable clears the reason.
          <span className="schedule-off-reason">Turned off: {s.disabledReason}</span>
        ) : (
          <span>
            {!s.enabled
              ? 'Paused / finished'
              : held || (s.nextAt ? formatDateTime(s.nextAt) : 'When a message arrives')}
          </span>
        )}
      </div>
      <StatusBadge status={s.enabled ? 'running' : 'paused'} />
      {s.data.kind !== 'once' && s.data.launch?.agentId && (
        <Button variant="outline" size="sm" aria-label={`Webhook of ${s.name}`} onClick={onWebhook}>
          Webhook
        </Button>
      )}
      <Button
        variant="outline"
        size="sm"
        onClick={() =>
          void act(() => request(`/schedules/${s.id}`, { enabled: !s.enabled }, 'PATCH'))
        }
      >
        {s.enabled ? 'Pause' : 'Enable'}
      </Button>
      <button
        aria-label={`Delete ${s.name}`}
        className="icon-button"
        onClick={() => void act(() => request(`/schedules/${s.id}`, {}, 'DELETE'))}
      >
        <X size={16} />
      </button>
    </div>
  );
}
