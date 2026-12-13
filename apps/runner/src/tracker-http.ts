import type { z } from 'zod';
import { COMMENT_LIMIT, type CommentList, type TrackerComment } from '@crewfloor/shared';

const TIMEOUT_MS = 30_000;

export function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Validates a tracker reply; a mismatch is one line naming the first bad field. */
export function parseReply<S extends z.ZodTypeAny>(
  tracker: string,
  schema: S,
  json: unknown,
  what: string,
): z.infer<S> {
  const result = schema.safeParse(json);
  if (result.success) return result.data;
  const [issue] = result.error.issues;
  throw new Error(
    `${tracker} sent an unexpected ${what}: ${issue.path.join('.')} ${issue.message}`,
  );
}

/** `fetch` with a 30 s timeout; network failures become one line naming `label`, never headers. */
export async function send(
  tracker: string,
  request: typeof fetch,
  url: string,
  init: RequestInit,
  label: string,
): Promise<Response> {
  try {
    return await request(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    if (e.name === 'TimeoutError' || e.name === 'AbortError')
      throw new Error(`${tracker} did not answer ${label} within 30 s`, { cause: e });
    throw new Error(`${tracker} request ${label} failed: ${e.message}`, { cause: e });
  }
}

/** One tracker comment in the shared shape: dates as UTC ISO, long fields cut. */
export const trackerComment = (c: TrackerComment): TrackerComment => ({
  ...c,
  author: c.author.slice(0, 200),
  body: c.body.slice(0, 30000),
  createdAt: new Date(c.createdAt).toISOString(),
  updatedAt: new Date(c.updatedAt).toISOString(),
});

/** The newest `COMMENT_LIMIT` of what was read, oldest first; `more` = the tracker had more. */
export function newestComments(read: TrackerComment[], more: boolean): CommentList {
  const sorted = [...read].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return {
    comments: sorted.slice(-COMMENT_LIMIT),
    truncated: more || sorted.length > COMMENT_LIMIT,
  };
}

/**
 * #94: the labels after a board edit: `current` minus `removeLabels` (never a `kept` one, such as a
 * source's filter labels) plus `addLabels`, compared ignoring case. Undefined = nothing changes.
 */
export function applyLabelChange(
  current: string[],
  change: { addLabels: string[]; removeLabels: string[] },
  kept: string[] = [],
): string[] | undefined {
  const key = (x: string) => x.toLowerCase();
  const keep = new Set(kept.map(key));
  const remove = new Set(change.removeLabels.map(key).filter((x) => !keep.has(x)));
  const next = current.filter((x) => !remove.has(key(x)));
  for (const label of change.addLabels)
    if (!next.some((x) => key(x) === key(label))) next.push(label);
  const same = next.length === current.length && next.every((x, i) => key(x) === key(current[i]));
  return same ? undefined : next;
}
