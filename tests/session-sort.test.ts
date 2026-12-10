import { describe, expect, it } from 'vitest';
import {
  filterSessions,
  shownStatuses,
  sortSessions,
} from '../apps/web/components/sessions/session-sort';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
// Hook evidence seen within the freshness window keeps its own status.
const session = (id: string, status: string, seenMsAgo: number, title = id) => ({
  id,
  title,
  status,
  managed: false,
  evidence: 'hook',
  lastSeen: ago(seenMsAgo),
});

describe('external session sort', () => {
  const list = [
    session('b', 'completed', 2_000, 'Bravo'),
    session('a', 'running', 5_000, 'alpha'),
    session('w', 'waiting_approval', 9_000, 'Whiskey'),
    session('old', 'running', 10 * 24 * 3600_000, 'Old'),
  ];
  const ids = (rows: Record<string, any>[]) => rows.map((r) => r.id);

  it('sorts by last seen both ways', () => {
    expect(ids(sortSessions(list, 'recent', NOW))).toEqual(['b', 'a', 'w', 'old']);
    expect(ids(sortSessions(list, 'oldest', NOW))).toEqual(['old', 'w', 'a', 'b']);
  });

  it('sorts by the shown status, needs-you first, stale ones last', () => {
    expect(ids(sortSessions(list, 'status', NOW))).toEqual(['w', 'a', 'b', 'old']);
  });

  it('sorts by name, case-insensitively', () => {
    expect(ids(sortSessions(list, 'name', NOW))).toEqual(['a', 'b', 'old', 'w']);
  });

  it('filters by the shown status and lists the statuses present', () => {
    expect(shownStatuses(list, NOW)).toEqual([
      'waiting_approval',
      'running',
      'completed',
      'unknown',
    ]);
    expect(ids(filterSessions(list, 'unknown', NOW))).toEqual(['old']);
    expect(filterSessions(list, 'all', NOW)).toHaveLength(4);
  });

  it('does not mutate the input', () => {
    const copy = [...list];
    sortSessions(list, 'name', NOW);
    expect(list).toEqual(copy);
  });
});
