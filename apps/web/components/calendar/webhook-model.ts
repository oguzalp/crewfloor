import {
  DEFAULT_SIGNATURE_HEADER,
  messagePaths,
  type DeliveryState,
  type ScheduleWebhook,
} from '@crewfloor/shared';

/** The webhook part of a schedule form (#192); condition values are typed as one line. */
export type WebhookDraft = Omit<ScheduleWebhook, 'conditions'> & {
  secret: string;
  conditions: { path: string; values: string }[];
};

export const newWebhookDraft = (): WebhookDraft => ({
  auth: 'bearer',
  header: DEFAULT_SIGNATURE_HEADER,
  fields: [],
  conditions: [],
  dailyLimit: 20,
  ownPermissions: false,
  secret: '',
});
export const webhookDraft = (w: ScheduleWebhook): WebhookDraft => ({
  ...w,
  conditions: w.conditions.map((c) => ({ path: c.path, values: c.values.join(', ') })),
  secret: '',
});
export function webhookBody({ secret, conditions, ...draft }: WebhookDraft) {
  return {
    ...draft,
    conditions: conditions.map((c) => ({
      path: c.path,
      values: c.values
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    })),
    ...(secret.trim() ? { secret: secret.trim() } : {}),
  };
}

export const authLabels: Record<ScheduleWebhook['auth'], { label: string; hint: string }> = {
  bearer: {
    label: 'Secret in a header',
    hint: 'The sender adds the header Authorization: Bearer <secret>. For scripts, CI jobs and Grafana.',
  },
  signature: {
    label: 'Signature',
    hint: 'The sender signs the message with the secret (HMAC-SHA256, hex). GitHub, Sentry and Grafana do this.',
  },
  standard: {
    label: 'Standard Webhooks',
    hint: 'The sender follows standardwebhooks.com: webhook-id, webhook-timestamp and webhook-signature.',
  },
};

export const deliveryLabels: Record<DeliveryState, string> = {
  waiting: 'Waiting to start',
  started: 'Started',
  not_matched: 'Did not match the conditions',
  over_limit: 'Not started: over the limit',
  line_full: 'Not started: ten were already waiting',
  paused: 'Not started: the schedule was paused or held',
  expired: 'Not started: it waited longer than a day',
};
const refusals: Record<string, string> = {
  bad_signature: 'the secret or signature was wrong',
  stale: 'it was more than 5 minutes old',
  no_secret: 'the secret cannot be read; make a new one',
};
export const refusalText = (reason: string) => refusals[reason] ?? 'it could not be checked';

export const webhookUrl = (id: string, publicUrl: unknown, origin: string) =>
  `${typeof publicUrl === 'string' && publicUrl ? publicUrl : origin}/api/v1/hooks/schedules/${id}`;

/** What a sender with the secret in a header runs. The secret stays a variable, out of the history. */
export const curlExample = (url: string) =>
  [
    `curl -X POST '${url}' \\`,
    '  -H "Authorization: Bearer $WEBHOOK_SECRET" \\',
    "  -H 'Content-Type: application/json' \\",
    `  -d '{"title":"Something happened"}'`,
  ].join('\n');

/** The plain values of a pasted example, or why it cannot be read. */
export function readExample(text: string) {
  if (!text.trim()) return { paths: [], error: '' };
  try {
    return { paths: messagePaths(JSON.parse(text)), error: '' };
  } catch {
    return { paths: [], error: 'This is not JSON' };
  }
}
/** A short name for a picked path: `data.issue.title` → `title`. */
export const fieldName = (path: string, taken: string[]) => {
  const last = path.split('.').at(-1)!.slice(0, 60);
  return taken.includes(last) ? path.slice(-60) : last;
};
