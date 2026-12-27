'use client';
import { webhookAuths, type WebhookAuth } from '@crewfloor/shared';
import { SelectField } from '../ui/select-field';
import { Field } from '../shell/common';
import { Conditions, MessageFields } from './webhook-rows';
import { authLabels, type WebhookDraft } from './webhook-model';

type Props = { draft: WebhookDraft; onChange: (draft: WebhookDraft) => void };

/** The settings of a schedule's webhook address, in the create and the settings dialog (#192). */
export function WebhookFields({ draft, onChange, isNew }: Props & { isNew: boolean }) {
  const set = (patch: Partial<WebhookDraft>) => onChange({ ...draft, ...patch });
  return (
    <fieldset className="flex flex-col gap-3 rounded border border-line p-3">
      <legend className="px-1 text-sm font-medium">Webhook</legend>
      <Field label="How the sender proves itself" hint={authLabels[draft.auth].hint}>
        <SelectField
          value={draft.auth}
          onChange={(e) => set({ auth: e.target.value as WebhookAuth })}
        >
          {webhookAuths.map((a) => (
            <option key={a} value={a}>
              {authLabels[a].label}
            </option>
          ))}
        </SelectField>
      </Field>
      {draft.auth === 'signature' && (
        <Field
          label="Signature header"
          hint="GitHub: X-Hub-Signature-256. Sentry: Sentry-Hook-Signature. Grafana: X-Grafana-Alerting-Signature."
        >
          <input required value={draft.header} onChange={(e) => set({ header: e.target.value })} />
        </Field>
      )}
      {isNew && (
        <Field
          label="Secret from the other service (optional)"
          hint="Leave empty and Crewfloor makes one. Sentry gives you its own: the client secret."
        >
          <input
            type="password"
            // "off" does not stop browsers from filling in a saved password.
            autoComplete="new-password"
            minLength={16}
            maxLength={500}
            value={draft.secret}
            onChange={(e) => set({ secret: e.target.value })}
          />
        </Field>
      )}
      <MessageFields draft={draft} set={set} />
      <Conditions draft={draft} set={set} />
      <Field label="Most runs in 24 hours">
        <input
          type="number"
          min={1}
          max={200}
          required
          value={draft.dailyLimit || ''}
          onChange={(e) => set({ dailyLimit: Number(e.target.value) })}
        />
      </Field>
      {draft.fields.length > 0 && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1 accent-accent"
            checked={draft.ownPermissions}
            onChange={(e) => set({ ownPermissions: e.target.checked })}
          />
          <span>
            Use the agent’s own permissions
            <small className="block text-xs text-muted">
              Off: the agent asks before commands, the network, apps and pushes, and cannot merge,
              because the message can hold instructions meant to mislead it. On: a stranger’s text
              could make it do whatever its permissions allow without asking.
            </small>
          </span>
        </label>
      )}
    </fieldset>
  );
}
