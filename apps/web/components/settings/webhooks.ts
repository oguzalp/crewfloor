import { relative } from '../shell/lib/format';

/** The webhook fields of a `/task-sources` row (#68); the secret itself is never returned. */
export type WebhookFields = {
  webhookUrl: string | null;
  webhookSecretSetAt: string | null;
  webhookLastAt: string | null;
  webhookStatus: 'ok' | 'bad_signature' | 'stale' | 'no_secret' | null;
};

const statusLabels: Record<NonNullable<WebhookFields['webhookStatus']>, string> = {
  ok: 'ok',
  bad_signature: 'bad signature',
  stale: 'stale (older than 60 s)',
  no_secret: 'no signing secret set',
};

// The API sends webhookUrl only on a hosted control plane, so null means local.
export const localWebhookNote = 'Webhooks need a hosted control plane; this tracker is polled.';

/** The secret and last-delivery lines under a tracker row; `failed` marks a refused delivery. */
export function webhookSummary(s: WebhookFields) {
  return {
    secret: s.webhookSecretSetAt
      ? `Signing secret set ${relative(s.webhookSecretSetAt)}`
      : 'No signing secret',
    delivery: s.webhookLastAt
      ? `Last delivery ${relative(s.webhookLastAt)}: ${s.webhookStatus ? statusLabels[s.webhookStatus] : 'unknown'}`
      : 'No delivery yet',
    failed: !!s.webhookStatus && s.webhookStatus !== 'ok',
  };
}
