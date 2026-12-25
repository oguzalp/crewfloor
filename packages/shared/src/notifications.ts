import { z } from 'zod';
import { classifyRequest, type PermissionCategory } from './permissions';
import { agentQuestions } from './questions';

/** #179: what a notification can be about; each channel picks its own. */
export const notificationEvents = ['needs_you', 'run_failed', 'workflow_done', 'run_done'] as const;
export const notificationEventSchema = z.enum(notificationEvents);
export type NotificationEvent = z.infer<typeof notificationEventSchema>;
export const defaultNotificationEvents: NotificationEvent[] = ['needs_you', 'run_failed'];

export const notificationFormats = ['slack', 'ntfy', 'json'] as const;
export type NotificationFormat = (typeof notificationFormats)[number];

const events = z
  .array(notificationEventSchema)
  .min(1, 'Pick at least one event')
  .max(20)
  .transform((x) => [...new Set(x)]);
const channel = z.strictObject({
  name: z.string().trim().min(1, 'Name the webhook').max(80),
  format: z.enum(notificationFormats),
  address: z.string().trim().min(1, 'Enter the address').max(2000),
  events,
  enabled: z.boolean(),
});
export const createNotificationChannelSchema = channel.extend({
  events: events.default(defaultNotificationEvents),
  enabled: z.boolean().default(true),
});
/** Without `address` the stored one stays. */
export const updateNotificationChannelSchema = channel.partial();

/** A webhook as the API lists it: never its address, which can hold a secret. */
export type NotificationChannel = {
  id: string;
  name: string;
  format: NotificationFormat;
  events: NotificationEvent[];
  enabled: boolean;
  lastSentAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
};

export const notificationItemsQuerySchema = z.object({
  /** The `now` of the answer before; without it only `now` comes back. */
  since: z.iso.datetime().optional(),
  events: z
    .string()
    .default('')
    .transform((x) => x.split(',').filter(Boolean))
    .pipe(z.array(notificationEventSchema).max(20)),
});

/** One thing to tell. It never holds a command, code, a diff or error text. */
export type NotificationItem = {
  event: NotificationEvent;
  id: string;
  title: string;
  agent: string | null;
  task: string | null;
  /** Where it opens, relative to Crewfloor's address. */
  path: string;
  at: string;
};

const LINES = 10;
const line = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
/** A name inside a sentence. */
export const notificationName = (text: string) => line(text, 80);
export const notificationTask = (text: string) => line(text, 160);

const asks: Record<PermissionCategory, string> = {
  read: 'read files',
  write: 'change files',
  bash: 'run a command',
  push: 'push',
  merge: 'merge',
  external: 'use an outside service',
};

/** What an inbox item asks for, in words of our own: its request can hold a command or an error. */
export function approvalTitle(request: Record<string, unknown>, agent: string | null) {
  const who = agent ? notificationName(agent) : 'An agent';
  const step = `Step “${notificationName(String(request.stepName ?? ''))}”`;
  switch (request.kind) {
    case 'budget':
      return `${who} is waiting on a budget limit`;
    case 'routine':
      return 'A routine is waiting for your go-ahead';
    case 'plan':
      return `${who} has a plan ready for you`;
    case 'batch':
      return 'A batch is paused';
    case 'workflow':
      if (request.action === 'start_step') return `${step} is waiting for your approval`;
      if (request.action === 'deliverables') return `${step} has files for you to review`;
      return `${step} stopped and needs you`;
  }
  if (agentQuestions(request)) return `${who} has a question`;
  const [first] = classifyRequest(request);
  return `${who} asks for permission${first ? ` to ${asks[first]}` : ''}`;
}

export type NotificationMessage = { title: string; lines: string[]; path: string };

/** One message for everything that is due, so a burst never floods. */
export function notificationMessage(items: NotificationItem[]): NotificationMessage {
  const [only] = items;
  if (only && items.length === 1)
    return { title: only.title, lines: only.task ? [only.task] : [], path: only.path };
  const asking = items.every((x) => x.event === 'needs_you');
  const shown = items.length > LINES ? items.slice(0, LINES - 1) : items;
  const lines = shown.map((x) => (x.task ? `${x.title}: ${x.task}` : x.title));
  if (items.length > shown.length) lines.push(`and ${items.length - shown.length} more`);
  return {
    title: asking ? `${items.length} items need you` : `${items.length} updates from Crewfloor`,
    lines,
    path: items.some((x) => x.event === 'needs_you') ? '/runs?approvals=1' : '/runs',
  };
}
