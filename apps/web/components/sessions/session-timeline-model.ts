import type { ExternalSessionEvent, ExternalSessionUsage } from '@crewfloor/shared';
import type { Snapshot } from '../shell/lib/snapshot';

type SessionRow = Snapshot['sessions'][number];

export const sessionHref = (id: string) => `/sessions/${encodeURIComponent(id)}`;

/** A session counts as live while its last provider event is under a minute old. */
export const sessionFresh = (session: SessionRow, now: number) =>
  now - new Date(session.lastSeen).getTime() < 60000;

/** External sessions fall back to "unknown" once stale or history-only: unknown is not done. */
export function sessionStatus(session: SessionRow, now: number): string {
  return !session.managed && (!sessionFresh(session, now) || session.evidence === 'history')
    ? 'unknown'
    : session.status;
}

/** Bodies cleared by the 20 MB per-session cap keep their row with `data.trimmed`. */
export const isTrimmed = (event: ExternalSessionEvent) =>
  event.text === null && event.data?.trimmed === true;

export type TimelineItem =
  | { type: 'prompt' | 'assistant' | 'thinking' | 'notice'; event: ExternalSessionEvent }
  | {
      type: 'tool';
      key: string;
      toolName: string;
      call?: ExternalSessionEvent;
      result?: ExternalSessionEvent;
    }
  | { type: 'trimmed'; key: string; count: number };

/**
 * Turns stored events into timeline items: a tool result joins the earlier call with the same
 * `tool_use_id`, and a run of trimmed events becomes one "Older content trimmed" marker.
 */
export function buildTimeline(events: ExternalSessionEvent[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  const openCalls = new Map<string, Extract<TimelineItem, { type: 'tool' }>>();
  for (const event of events) {
    // Codex token reports (#239) count toward the header totals but are not conversation.
    if (event.kind === 'notice' && event.data?.usage === true) continue;
    if (isTrimmed(event)) {
      const last = items[items.length - 1];
      if (last?.type === 'trimmed') last.count += 1;
      else items.push({ type: 'trimmed', key: event.id, count: 1 });
      continue;
    }
    if (event.kind === 'tool_call') {
      const tool = {
        type: 'tool' as const,
        key: event.id,
        toolName: toolLabel(event),
        call: event,
      };
      if (event.toolUseId) openCalls.set(event.toolUseId, tool);
      items.push(tool);
      continue;
    }
    if (event.kind === 'tool_result') {
      const open = event.toolUseId ? openCalls.get(event.toolUseId) : undefined;
      if (open && !open.result) open.result = event;
      else items.push({ type: 'tool', key: event.id, toolName: toolLabel(event), result: event });
      continue;
    }
    items.push({ type: event.kind, event });
  }
  return items;
}

const toolLabel = (event: ExternalSessionEvent) => event.toolName || 'Tool';

const count = (n: number) => n.toLocaleString();

/** Session totals as one line; cache parts appear only when the provider reported them. */
export function usageText(usage: ExternalSessionUsage) {
  return [
    `${count(usage.input)} in`,
    `${count(usage.output)} out`,
    ...(usage.cacheRead ? [`${count(usage.cacheRead)} cache read`] : []),
    ...(usage.cacheCreation ? [`${count(usage.cacheCreation)} cache write`] : []),
  ].join(' · ');
}

const tokenField = (session: SessionRow, field: string): number | null => {
  const value: unknown = session.data?.[field];
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
};

/** Context size of the latest model turn, which the transcript tails report (#238, #239). */
export const contextTokens = (session: SessionRow) => tokenField(session, 'contextTokens');

/** "12,000 tokens", or "12,000 of 258,400 tokens" when the provider names its window (Codex). */
export function contextText(session: SessionRow): string | null {
  const used = contextTokens(session);
  if (used === null) return null;
  const window = tokenField(session, 'contextWindow');
  return window ? `${count(used)} of ${count(window)} tokens` : `${count(used)} tokens`;
}
