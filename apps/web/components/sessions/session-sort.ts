import { sessionStatus } from './session-timeline-model';

type Row = Record<string, any>;

export const sessionSorts = {
  recent: 'Last seen, newest first',
  oldest: 'Last seen, oldest first',
  status: 'Status (needs you first)',
  name: 'Name',
} as const;
export type SessionSort = keyof typeof sessionSorts;

// Needs the user first, then live work, then finished, then unknown (stale or history only).
const statusRank = (status: string) =>
  ({
    waiting_approval: 0,
    failed: 1,
    interrupted: 1,
    running: 2,
    dispatching: 2,
    idle: 3,
    completed: 4,
    cancelled: 4,
  })[status] ?? 5;

const seen = (s: Row) => new Date(s.lastSeen).getTime() || 0;

/** Sorted copy; ties fall back to the newest last-seen. Uses the status the list shows. */
export function sortSessions(sessions: Row[], sort: SessionSort, now: number): Row[] {
  const byRecent = (a: Row, b: Row) => seen(b) - seen(a);
  const compare: Record<SessionSort, (a: Row, b: Row) => number> = {
    recent: byRecent,
    oldest: (a, b) => seen(a) - seen(b),
    status: (a, b) =>
      statusRank(sessionStatus(a, now)) - statusRank(sessionStatus(b, now)) || byRecent(a, b),
    name: (a, b) => String(a.title).localeCompare(String(b.title)) || byRecent(a, b),
  };
  return [...sessions].sort(compare[sort]);
}

/** The statuses shown in this list, in the status sort's order, for the filter. */
export const shownStatuses = (sessions: Row[], now: number) =>
  [...new Set(sessions.map((s) => sessionStatus(s, now)))].sort(
    (a, b) => statusRank(a) - statusRank(b) || a.localeCompare(b),
  );

export const filterSessions = (sessions: Row[], status: string, now: number) =>
  status === 'all' ? sessions : sessions.filter((s) => sessionStatus(s, now) === status);
