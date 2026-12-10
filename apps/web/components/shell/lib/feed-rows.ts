import { describeEvent, type Activity, type EventRow, type RunLike } from './activity';

export type FeedRow = { id: string; described: Activity; count: number };

/** A session event's provider session, e.g. `claude:abc`; null for other events. */
export const sessionKey = (event: EventRow) =>
  event.type === 'session' && typeof event.data?.nativeId === 'string'
    ? `${String(event.data.provider)}:${event.data.nativeId}`
    : null;

/**
 * The Activity feed's rows, newest first (#283). Every hook of an external session is its own
 * `session` event, mostly with the same status, so a session line shows only when that session's
 * status changes; any remaining identical consecutive lines collapse into one row with a count,
 * keeping the newest time.
 */
export function feedRows(events: EventRow[], runs: RunLike[]): FeedRow[] {
  // Walk oldest first to know each session's previous status, then restore newest-first order.
  const lastStatus = new Map<string, unknown>();
  const kept: { event: EventRow; described: Activity }[] = [];
  for (const event of [...events].reverse()) {
    const described = describeEvent(event, runs);
    if (!described) continue;
    const key = sessionKey(event);
    if (key) {
      if (lastStatus.get(key) === event.data.status) continue;
      lastStatus.set(key, event.data.status);
    }
    kept.push({ event, described });
  }
  const rows: FeedRow[] = [];
  for (const { event, described } of kept.reverse()) {
    const previous = rows.at(-1);
    if (previous && previous.described.text === described.text) previous.count += 1;
    else rows.push({ id: event.id, described, count: 1 });
  }
  return rows;
}
