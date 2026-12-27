import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { z } from 'zod';

/**
 * Per-tracker rules for a signed delivery (#68): how it is signed, which id dedups it, and which
 * external ids it names. Nothing else is read from the payload. Sources (read 2026-12-09):
 * GitHub docs "validating webhook deliveries", linear.app/developers/webhooks,
 * developers.asana.com/docs/webhooks-guide, developers.notion.com/reference/webhooks,
 * developer.atlassian.com/cloud/jira/platform/webhooks.
 */
export const hookKinds = ['github', 'linear', 'jira', 'asana', 'notion'] as const;
export type HookKind = (typeof hookKinds)[number];
export const isHookKind = (kind: string): kind is HookKind =>
  (hookKinds as readonly string[]).includes(kind);
export type Verdict = 'ok' | 'bad_signature' | 'stale';

/** At most this many ids per delivery, each 1–200 characters, as a task's external id. */
export const MAX_HINTS = 100;
// Linear signs `webhookTimestamp` (ms) into the body; a replay older than this is refused.
const LINEAR_WINDOW_MS = 60_000;

const signatureHeader: Record<HookKind, [name: string, prefix: string]> = {
  github: ['x-hub-signature-256', 'sha256='],
  linear: ['linear-signature', ''],
  jira: ['x-hub-signature', 'sha256='],
  asana: ['x-hook-signature', ''],
  notion: ['x-notion-signature', 'sha256='],
};
const deliveryHeader: Partial<Record<HookKind, string>> = {
  github: 'x-github-delivery',
  linear: 'linear-delivery',
  jira: 'x-atlassian-webhook-identifier',
};

export const header = (headers: IncomingHttpHeaders, name: string) => {
  const value = headers[name];
  return typeof value === 'string' ? value : undefined;
};
export const sha256 = (raw: Buffer) => createHash('sha256').update(raw).digest('hex');
export const hmac = (secret: string, raw: Buffer) =>
  createHmac('sha256', secret).update(raw).digest('hex');
/** Constant-time compare that also survives a value of the wrong length. */
export function same(given: string | undefined, expected: string) {
  if (given === undefined) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function parseJson(raw: Buffer): unknown {
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    return undefined;
  }
}

export function verify(
  kind: HookKind,
  secret: string,
  raw: Buffer,
  headers: IncomingHttpHeaders,
  now = Date.now(),
): Verdict {
  const [name, prefix] = signatureHeader[kind];
  if (!same(header(headers, name), prefix + hmac(secret, raw))) return 'bad_signature';
  if (kind === 'linear') {
    const sent = z.object({ webhookTimestamp: z.number() }).safeParse(parseJson(raw));
    if (!sent.success || Math.abs(now - sent.data.webhookTimestamp) > LINEAR_WINDOW_MS)
      return 'stale';
  }
  return 'ok';
}

/** The tracker's own delivery id, the same on its retries; Asana sends none, so the body hash. */
export function deliveryId(
  kind: HookKind,
  raw: Buffer,
  headers: IncomingHttpHeaders,
  body: unknown,
) {
  const name = deliveryHeader[kind];
  const id = name
    ? header(headers, name)
    : kind === 'notion'
      ? z.object({ id: z.string() }).safeParse(body).data?.id
      : undefined;
  return id && id.length <= 200 ? id : sha256(raw);
}

const anyId = z.union([z.string(), z.number()]).transform(String);
const githubShape = z.object({
  issue: z.object({ number: z.number().int(), pull_request: z.unknown().optional() }),
});
const linearShape = z.object({
  type: z.string(),
  data: z.object({ id: z.string(), issueId: z.string().optional() }),
});
const jiraShape = z.object({ issue: z.object({ id: anyId }) });
const asanaRef = z.object({ gid: z.string(), resource_type: z.string() });
const asanaShape = z.object({
  events: z.array(z.object({ resource: asanaRef, parent: asanaRef.nullish() })),
});
const notionShape = z.object({
  entity: z.object({ id: z.string(), type: z.string() }).optional(),
  data: z.object({ page_id: z.string().optional() }).optional(),
});

// A shape we cannot read yields no ids: it is not a forgery, so the delivery still counts.
const extractors: Record<HookKind, (body: unknown) => string[]> = {
  github: (body) => {
    const issue = githubShape.safeParse(body).data?.issue;
    // A pull request is not a task (an `issue_comment` on one lands here too).
    return issue && issue.pull_request === undefined ? [String(issue.number)] : [];
  },
  linear: (body) => {
    const event = linearShape.safeParse(body).data;
    if (event?.type === 'Issue') return [event.data.id];
    return event?.type === 'Comment' && event.data.issueId ? [event.data.issueId] : [];
  },
  jira: (body) => {
    const issue = jiraShape.safeParse(body).data?.issue;
    return issue ? [issue.id] : [];
  },
  asana: (body) =>
    (asanaShape.safeParse(body).data?.events ?? []).flatMap(({ resource, parent }) =>
      resource.resource_type === 'task'
        ? [resource.gid]
        : resource.resource_type === 'story' && parent?.resource_type === 'task'
          ? [parent.gid]
          : [],
    ),
  notion: (body) => {
    const event = notionShape.safeParse(body).data;
    if (event?.entity?.type === 'page') return [event.entity.id];
    return event?.data?.page_id ? [event.data.page_id] : [];
  },
};

export function extractIds(kind: HookKind, body: unknown) {
  const ids = extractors[kind](body).filter((id) => id.length >= 1 && id.length <= 200);
  return [...new Set(ids)].slice(0, MAX_HINTS);
}

/** Notion's one-time handshake: an unsigned body holding only the verification token. */
export const notionHandshake = z
  .object({ verification_token: z.string().min(1).max(500) })
  .strict();
