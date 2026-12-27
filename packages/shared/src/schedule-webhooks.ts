import { z } from 'zod';
import type { Permissions } from './agents';

/** #192: how a sender proves itself to a schedule's own address. */
export const webhookAuths = ['bearer', 'signature', 'standard'] as const;
export type WebhookAuth = (typeof webhookAuths)[number];
export const DEFAULT_SIGNATURE_HEADER = 'X-Hub-Signature-256';

/** Dot-separated keys and list positions: `data.issue.title`, `alerts.0.labels`. */
const fieldPath = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^.\s]+(\.[^.\s]+)*$/, 'Write a field as names with dots between them');
export const scheduleWebhookSchema = z
  .object({
    auth: z.enum(webhookAuths),
    /** `signature` only: the header that holds the signature. */
    header: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9-]{1,100}$/, 'Write the header name only')
      .default(DEFAULT_SIGNATURE_HEADER),
    fields: z
      .array(z.object({ name: z.string().trim().min(1).max(60), path: fieldPath }).strict())
      .max(10)
      .default([]),
    /** All must hold; each one when the field equals any of its values. */
    conditions: z
      .array(
        z
          .object({
            path: fieldPath,
            values: z.array(z.string().trim().min(1).max(200)).min(1).max(10),
          })
          .strict(),
      )
      .max(3)
      .default([]),
    dailyLimit: z.number().int().min(1).max(200).default(20),
    /** An admin lifted the limits a run with outside text has. */
    ownPermissions: z.boolean().default(false),
  })
  .strict();
export type ScheduleWebhook = z.infer<typeof scheduleWebhookSchema>;
/** A secret the sender gave; without one Crewfloor makes it. */
const secretLength =
  'Secret from the other service: 16 to 500 characters, or leave it empty and Crewfloor makes one';
export const webhookSecretInput = z
  .string()
  .trim()
  .min(16, secretLength)
  .max(500, secretLength)
  .optional();
export const scheduleWebhookInputSchema = scheduleWebhookSchema.extend({
  secret: webhookSecretInput,
});
export const webhookSecretSchema = z.object({ secret: webhookSecretInput }).strict();
/** Room for the message after the prompt, so a retry still fits a launch's own limit. */
export const WEBHOOK_PROMPT_LIMIT = 25_000;
export const webhookPromptError = `With a webhook address the prompt can hold at most ${WEBHOOK_PROMPT_LIMIT} characters`;

/** `settings.webhooks`: where the internet reaches this install, when that is not its own address. */
export const webhookAddressSchema = z
  .object({
    publicUrl: z
      .url({ protocol: /^https?$/ })
      .max(300)
      .refine((x) => {
        // Runs beside the check above, so the text may be no address at all.
        const u = URL.canParse(x) ? new URL(x) : null;
        return !!u && u.pathname === '/' && !u.search && !u.hash && !u.username && !u.password;
      }, 'Use only the start of the address, such as https://hooks.example.com')
      .transform((x) => (URL.canParse(x) ? new URL(x).origin : x))
      .nullable()
      .default(null),
  })
  .strict();

export const deliveryStates = [
  'waiting',
  'started',
  'not_matched',
  'over_limit',
  'line_full',
  'paused',
  'expired',
] as const;
export type DeliveryState = (typeof deliveryStates)[number];
export type ScheduleDelivery = {
  id: string;
  state: DeliveryState;
  repeats: number;
  runId: string | null;
  receivedAt: string;
};

/** One chosen field of a message; null when the message does not have it. */
export type MessageValue = { name: string; value: string | null };

/** A field of a JSON message as text, or null when it is not there. */
export function messageField(body: unknown, path: string): string | null {
  let value = body;
  for (const key of path.split('.')) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return null;
    value = (value as Record<string, unknown>)[key];
  }
  if (value === null || value === undefined) return null;
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}
export const messageMatches = (body: unknown, conditions: ScheduleWebhook['conditions']) =>
  conditions.every((c) => {
    const value = messageField(body, c.path);
    return value !== null && c.values.includes(value.trim());
  });

/** The paths of a message's plain values, for picking them in the dialog. */
export function messagePaths(body: unknown, limit = 100): { path: string; value: string }[] {
  const found: { path: string; value: string }[] = [];
  const visit = (value: unknown, path: string) => {
    if (found.length >= limit) return;
    if (typeof value === 'object' && value !== null) {
      for (const [key, inner] of Object.entries(value))
        // A key with a dot or a space cannot be written as a path.
        if (/^[^.\s]+$/.test(key)) visit(inner, path ? `${path}.${key}` : key);
    } else if (path && value !== null) found.push({ path, value: String(value) });
  };
  visit(body, '');
  return found;
}

const asks = (level: Permissions[keyof Permissions]) => (level === 'allow' ? 'ask' : level);
/**
 * A run whose prompt holds text from outside (#192). It works in its own worktree as the agent may;
 * what reaches further asks first. In the project's own folder a write reaches further too.
 */
export const outsideTextPermissions = (p: Permissions, runInPlace: boolean): Permissions => ({
  ...p,
  write: runInPlace ? asks(p.write) : p.write,
  bash: asks(p.bash),
  external: asks(p.external),
  push: asks(p.push),
  merge: 'deny',
});
