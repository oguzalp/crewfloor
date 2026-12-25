'use client';
import { useState } from 'react';
import {
  defaultNotificationEvents,
  notificationFormats,
  type NotificationChannel,
  type NotificationFormat,
} from '@crewfloor/shared';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { SelectField } from '../ui/select-field';
import { NotificationEvents } from './notification-events';
import { formats } from './notifications';

/** Adds or changes a webhook. The stored address is never shown again; empty keeps it. */
export function NotificationWebhookDialog({
  channel,
  onClose,
  onSaved,
}: {
  channel: NotificationChannel | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { request } = useWorkspace();
  const [format, setFormat] = useState<NotificationFormat>(channel?.format ?? 'slack');
  const save = async (form: FormData) => {
    const address = String(form.get('address') ?? '').trim();
    const body = {
      name: String(form.get('name') ?? ''),
      format,
      events: form.getAll('events'),
      ...(address || !channel ? { address } : {}),
    };
    if (channel) await request(`/notification-channels/${channel.id}`, body, 'PATCH');
    else await request('/notification-channels', body);
    onSaved();
  };
  return (
    <FormDialog
      open
      onClose={onClose}
      title={channel ? `Edit ${channel.name}` : 'Add webhook'}
      description="Crewfloor sends a short message to this address."
      submitLabel={channel ? 'Save' : 'Add webhook'}
      message={channel ? 'Webhook saved' : 'Webhook added'}
      onSubmit={save}
    >
      <Field label="Name">
        <input
          name="name"
          required
          maxLength={80}
          autoComplete="off"
          defaultValue={channel?.name}
        />
      </Field>
      <Field label="Format">
        <SelectField
          value={format}
          onChange={(e) => setFormat(e.target.value as NotificationFormat)}
        >
          {notificationFormats.map((f) => (
            <option key={f} value={f}>
              {formats[f].label}
            </option>
          ))}
        </SelectField>
      </Field>
      <Field
        label="Address"
        hint={
          channel
            ? 'Leave empty to keep the stored address; it is not shown.'
            : formats[format].hint
        }
      >
        <input
          name="address"
          type="password"
          required={!channel}
          maxLength={2000}
          autoComplete="off"
          spellCheck={false}
          placeholder={formats[format].placeholder}
        />
      </Field>
      <NotificationEvents
        legend="Tells about"
        value={channel?.events ?? defaultNotificationEvents}
      />
    </FormDialog>
  );
}
