import { describe, it, expect } from 'vitest';
import type { EventRow } from '../apps/web/components/shell/lib/activity';
import { feedRows } from '../apps/web/components/shell/lib/feed-rows';

let n = 0;
const hook = (status: string, nativeId = 'a', path = '/Users/me/crewfloor'): EventRow => ({
  id: `e${++n}`,
  runId: null,
  type: 'session',
  data: { provider: 'claude', nativeId, title: 'Claude Code session', path, status },
  at: new Date(Date.UTC(2026, 11, 9, 10, 0, n)).toISOString(),
});
const err = (message: string): EventRow => ({
  id: `e${++n}`,
  runId: 'run-1',
  type: 'error',
  data: { message },
  at: new Date(Date.UTC(2026, 11, 9, 10, 0, n)).toISOString(),
});
// The feed gets events newest first.
const newestFirst = (...events: EventRow[]) => events.reverse();

describe('feedRows (#283)', () => {
  it('shows an external session line only when its status changes, naming the folder', () => {
    const rows = feedRows(
      newestFirst(hook('running'), hook('running'), hook('running'), hook('idle'), hook('running')),
      [],
    );
    expect(rows.map((r) => [r.described.text, r.count])).toEqual([
      ['External Claude Code session in crewfloor is running', 1],
      ['External Claude Code session in crewfloor is idle', 1],
      ['External Claude Code session in crewfloor is running', 1],
    ]);
  });

  it('tracks each session on its own', () => {
    const rows = feedRows(
      newestFirst(hook('running', 'a'), hook('running', 'b', '/w/other'), hook('running', 'a')),
      [],
    );
    expect(rows.map((r) => r.described.text)).toEqual([
      'External Claude Code session in other is running',
      'External Claude Code session in crewfloor is running',
    ]);
  });

  it('collapses identical consecutive lines into one row with a count and the newest time', () => {
    const events = newestFirst(err('Provider timed out'), err('Provider timed out'), err('Other'));
    const rows = feedRows(events, []);
    expect(rows.map((r) => [r.described.text, r.count])).toEqual([
      ['Other', 1],
      ['Provider timed out', 2],
    ]);
    expect(rows[1].described.at).toBe(events[1].at);
  });
});
