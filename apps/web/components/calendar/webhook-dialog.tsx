'use client';
import { useState } from 'react';
import type { ScheduleWebhook } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { Field } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { WebhookAddress, type Schedule } from './webhook-address';
import { WebhookFields } from './webhook-fields';
import { WebhookMessages } from './webhook-messages';
import { newWebhookDraft, webhookBody, webhookDraft } from './webhook-model';

/** A schedule's webhook address: where to send, what came, and its settings (#192). */
export function ScheduleWebhookDialog({
  schedule,
  secret,
  onSecret,
  onClose,
}: {
  schedule: Schedule;
  /** Shown this once, right after it was made. */
  secret: string | null;
  onSecret: (secret: string | null) => void;
  onClose: () => void;
}) {
  const { error } = useWorkspace();
  const webhook = schedule.webhook as ScheduleWebhook | null;
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={`Webhook of ${schedule.name}`}
      description="Another program starts this schedule by sending a message to its address."
    >
      <div className="dialog-form">
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        {webhook && <WebhookAddress schedule={schedule} webhook={webhook} secret={secret} />}
        {webhook && <WebhookMessages schedule={schedule} />}
        <Settings
          // The form starts again from what was saved.
          key={JSON.stringify(webhook)}
          schedule={schedule}
          webhook={webhook}
          onSecret={onSecret}
          onClose={onClose}
        />
      </div>
    </Dialog>
  );
}

function Settings({
  schedule,
  webhook,
  onSecret,
  onClose,
}: {
  schedule: Schedule;
  webhook: ScheduleWebhook | null;
  onSecret: (secret: string | null) => void;
  onClose: () => void;
}) {
  const { act, request, loading } = useWorkspace();
  const [draft, setDraft] = useState(() => (webhook ? webhookDraft(webhook) : newWebhookDraft()));
  const [own, setOwn] = useState('');
  const path = `/schedules/${schedule.id}/webhook`;
  const save = () =>
    act(async () => {
      const made = await request(path, webhookBody(draft), 'PUT');
      if (made.secret) onSecret(made.secret);
    }, 'Webhook saved');
  const changeSecret = () => {
    if (!confirm('Replace the secret? Messages with the old one are refused from now on.')) return;
    void act(async () => {
      const made = await request(`${path}/secret`, own.trim() ? { secret: own.trim() } : {});
      onSecret(made.secret ?? null);
      setOwn('');
    }, 'Secret replaced');
  };
  const remove = () => {
    if (!confirm('Remove the address? Messages to it are refused from now on.')) return;
    void act(async () => {
      await request(path, undefined, 'DELETE');
      onClose();
    }, 'Webhook removed');
  };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <WebhookFields draft={draft} onChange={setDraft} isNew={!webhook} />
      {webhook && (
        <details>
          <summary className="cursor-pointer text-sm">Replace the secret</summary>
          <Field
            label="New secret from the other service (optional)"
            hint="Leave empty and Crewfloor makes one."
          >
            <input
              type="password"
              // "off" does not stop browsers from filling in a saved password.
              autoComplete="new-password"
              minLength={16}
              maxLength={500}
              value={own}
              onChange={(e) => setOwn(e.target.value)}
            />
          </Field>
          <Button type="button" variant="outline" size="sm" onClick={changeSecret}>
            Replace secret
          </Button>
        </details>
      )}
      <div className="dialog-actions">
        {webhook && schedule.data.kind !== 'webhook' && (
          <Button type="button" variant="ghost" onClick={remove}>
            Remove address
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={onClose}>
          Close
        </Button>
        <Button disabled={loading}>{webhook ? 'Save settings' : 'Create address'}</Button>
      </div>
    </form>
  );
}
