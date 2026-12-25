'use client';
import { useCallback, useEffect, useState } from 'react';
import { BellRing, Plus } from 'lucide-react';
import type { NotificationChannel } from '@crewfloor/shared';
import { Skeleton } from '../ui/skeleton';
import { Switch } from '../ui/switch';
import { Empty, PanelHeading } from '../shell/common';
import { relative } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { NotificationWebhookDialog } from './notification-webhook-dialog';
import { eventLabels, formats } from './notifications';

type Listed = { canStore: boolean; channels: NotificationChannel[] };

/** Webhooks that carry notifications to Slack, a phone or anything that takes JSON (#179). */
export function NotificationWebhooks() {
  const { request, act, setError } = useWorkspace();
  const [listed, setListed] = useState<Listed | null>(null);
  const [editing, setEditing] = useState<NotificationChannel | 'new' | null>(null);
  const load = useCallback(
    () => request('/notification-channels').then(setListed, (e: Error) => setError(e.message)),
    [request, setError],
  );
  useEffect(() => void load(), [load]);
  const change = (path: string, method: string, body?: object, message?: string) =>
    act(async () => {
      await request(`/notification-channels/${path}`, body, method);
      await load();
    }, message);
  const test = (c: NotificationChannel) =>
    act(async () => {
      const { error } = await request(`/notification-channels/${c.id}/test`, {});
      await load();
      if (error) throw new Error(`${c.name}: ${error}`);
    }, `Test sent to ${c.name}`);
  const remove = (c: NotificationChannel) => {
    if (confirm(`Delete ${c.name}? Nothing is sent there any more.`))
      void change(c.id, 'DELETE', undefined, 'Webhook deleted');
  };
  const channels = listed?.channels;
  return (
    <section className="panel">
      <PanelHeading
        title="Webhooks"
        count={channels?.length}
        right={
          <button
            className="text-button teal"
            disabled={!listed?.canStore}
            onClick={() => setEditing('new')}
          >
            <Plus size={14} /> Add webhook
          </button>
        }
      />
      {!listed && <Skeleton label="Loading webhooks" className="mx-3 mb-3 h-8" />}
      {listed && !listed.canStore && (
        <p className="error-text px-3 pb-3" role="alert">
          Set CREWFLOOR_SECRET_KEY on the server to add a webhook. Its address is stored encrypted
          with that key.
        </p>
      )}
      {listed?.canStore && !channels?.length && (
        <Empty
          icon={BellRing}
          title="No webhooks"
          description="Add one to hear from Crewfloor in Slack or on your phone, also when no tab is open."
        />
      )}
      {!!channels?.length && (
        <div className="table-scroll">
          <table className="run-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Tells about</th>
                <th>Last message</th>
                <th>On</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {channels.map((c) => (
                <tr key={c.id} data-testid="notification-webhook">
                  <td>
                    {c.name}
                    <div className="subtle">{formats[c.format].label}</div>
                  </td>
                  <td>{c.events.map((e) => eventLabels[e].label).join(', ')}</td>
                  <td>
                    {c.lastSentAt ? relative(c.lastSentAt) : 'Never'}
                    {c.lastError && (
                      <div className="error-text">
                        {c.lastError}
                        {c.lastErrorAt && ` (${relative(c.lastErrorAt)})`}
                      </div>
                    )}
                  </td>
                  <td>
                    <Switch
                      aria-label={`Send to ${c.name}`}
                      checked={c.enabled}
                      onChange={(enabled) => void change(c.id, 'PATCH', { enabled })}
                    />
                  </td>
                  <td className="nowrap">
                    <div className="flex gap-3">
                      <button className="text-button" onClick={() => void test(c)}>
                        Send test
                      </button>
                      <button className="text-button" onClick={() => setEditing(c)}>
                        Edit
                      </button>
                      <button className="text-button" onClick={() => remove(c)}>
                        Delete
                      </button>
                    </div>{' '}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="panel-footer">
        A message names the agent and the task and links here. It never holds a command, code or an
        error text.
      </div>
      {editing && (
        <NotificationWebhookDialog
          channel={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => void load()}
        />
      )}
    </section>
  );
}
