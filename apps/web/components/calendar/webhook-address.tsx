'use client';
import { formatDateTime } from '../../lib/format-date';
import { useState } from 'react';
import type { ScheduleWebhook } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Field } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { CopyButton } from '../ui/copy-button';
import { curlExample, refusalText, webhookUrl } from './webhook-model';

export type Schedule = Record<string, any> & { id: string; name: string };

/** Where to send, the secret while it can be seen, and the last refused message. */
export function WebhookAddress({
  schedule,
  webhook,
  secret,
}: {
  schedule: Schedule;
  webhook: ScheduleWebhook;
  secret: string | null;
}) {
  const { snapshot } = useWorkspace();
  const url = webhookUrl(
    schedule.id,
    snapshot.settings.webhooks?.publicUrl,
    window.location.origin,
  );
  return (
    <div className="flex flex-col gap-3">
      <Copied label="Address" value={url} copy="Copy webhook address" />
      {secret && (
        <div role="status" className="rounded border border-line p-3">
          <Copied label="Secret" value={secret} copy="Copy webhook secret" />
          <small className="subtle">Copy it now. Crewfloor cannot show it again.</small>
        </div>
      )}
      {webhook.auth === 'bearer' && (
        <details>
          <summary className="cursor-pointer text-sm">Try it from a terminal</summary>
          <pre className="my-2 overflow-auto rounded border border-line bg-panel-2 p-2 text-xs">
            {curlExample(url)}
          </pre>
          <CopyButton text={curlExample(url)} label="Copy curl example" />
        </details>
      )}
      <PublicAddress />
      {schedule.webhookRefused && (
        <p className="error-text" role="status">
          Refused a message {formatDateTime(schedule.webhookRefusedAt)}:{' '}
          {refusalText(schedule.webhookRefused)}.
        </p>
      )}
    </div>
  );
}

/** A value to take along, with its copy button beside it. */
function Copied({ label, value, copy }: { label: string; value: string; copy: string }) {
  return (
    <div className="flex items-end gap-2">
      <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        <span>{label}</span>
        <input readOnly className="w-full font-mono" spellCheck={false} value={value} />
      </label>
      <CopyButton text={value} label={copy} />
    </div>
  );
}

/** One for the whole install: what the internet reaches it by, such as a tunnel's address. */
function PublicAddress() {
  const { snapshot, act, request } = useWorkspace();
  const saved = String(snapshot.settings.webhooks?.publicUrl ?? '');
  const [value, setValue] = useState(saved);
  const save = () =>
    void act(
      () => request('/settings/webhooks', { publicUrl: value.trim() || null }, 'PUT'),
      'Public address saved',
    );
  return (
    <details>
      <summary className="cursor-pointer text-sm">Messages from the internet</summary>
      <Field
        label="Public address for webhooks"
        hint="For all schedules. A local Crewfloor needs a tunnel that publishes only /api/v1/hooks/; the Schedules guide shows how. Empty: the address you see in the browser."
      >
        <input
          type="url"
          placeholder="https://hooks.example.com"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </Field>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={value.trim() === saved}
        onClick={save}
      >
        Save public address
      </Button>
    </details>
  );
}
