'use client';
import { Button } from '../ui/button';
import { Field } from '../shell/common';
import { FormDialog } from '../shell/form-dialog';
import { useWorkspace } from '../shell/workspace';
import { CopyButton } from './api-token-dialog';
import { localWebhookNote, webhookSummary, type WebhookFields } from './webhooks';

export type WebhookSource = WebhookFields & {
  id: string;
  name: string;
  webhookPendingToken: string | null;
};

/** The webhook lines of a tracker row: URL with copy, secret set/at, last delivery. */
export function WebhookSummary({ source }: { source: WebhookSource }) {
  if (!source.webhookUrl) return <small className="subtle">{localWebhookNote}</small>;
  const { secret, delivery, failed } = webhookSummary(source);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <code className="truncate" data-testid="webhook-url">
          {source.webhookUrl}
        </code>
        <CopyButton text={source.webhookUrl} label={`Copy webhook URL of ${source.name}`} />
      </div>
      <small>
        {secret} · <span className={failed ? 'error-text' : undefined}>{delivery}</span>
      </small>
    </div>
  );
}

/** Sets or clears the signing secret through PATCH; the API seals it and never returns it. */
export function WebhookDialog({
  source,
  onClose,
  onSaved,
}: {
  source: WebhookSource;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { request, act } = useWorkspace();
  const save = (webhookSecret: string | null) =>
    request(`/task-sources/${source.id}`, { webhookSecret }, 'PATCH').then(onSaved);
  const clear = () =>
    act(async () => {
      await save(null);
      onClose();
    }, 'Secret cleared');
  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Webhook secret for ${source.name}`}
      submitLabel="Set secret"
      message="Secret set"
      onSubmit={(form) => save(String(form.get('secret') ?? ''))}
    >
      {source.webhookPendingToken && (
        <Field
          label="Notion verification token"
          hint="Paste it into Notion's Verify dialog, then set the same token as the secret below."
        >
          <input readOnly value={source.webhookPendingToken} className="font-mono" />
          <CopyButton text={source.webhookPendingToken} label="Copy verification token" />
        </Field>
      )}
      <Field
        label="Signing secret"
        hint="The secret the tracker signs deliveries with (8 to 500 characters). It cannot be shown again."
      >
        <input
          name="secret"
          type="password"
          required
          minLength={8}
          maxLength={500}
          autoComplete="off"
        />
      </Field>
      {source.webhookSecretSetAt && (
        <Button type="button" variant="ghost" onClick={() => void clear()}>
          Clear secret
        </Button>
      )}
    </FormDialog>
  );
}
