import { describe, it, expect } from 'vitest';
import type { AgentMetrics } from '@crewfloor/shared';
import {
  fillDays,
  formatDuration,
  formatMetric,
  sortAgents,
} from '../apps/web/components/metrics/metrics-format';

describe('formatMetric', () => {
  it('shows no data for null and a real 0 as 0', () => {
    expect(formatMetric(null, 'count')).toBe('no data');
    expect(formatMetric(null, 'usd')).toBe('no data');
    expect(formatMetric(0, 'count')).toBe('0');
    expect(formatMetric(0, 'usd')).toBe('$0.00');
    expect(formatMetric(0, 'percent')).toBe('0 %');
  });
  it('formats percent, cost and duration', () => {
    expect(formatMetric(0.666, 'percent')).toBe('67 %');
    expect(formatMetric(1.234, 'usd')).toBe('$1.23');
    expect(formatMetric(90, 'duration')).toBe('2 min');
    expect(formatDuration(42)).toBe('42 s');
    expect(formatDuration(5400)).toBe('1.5 h');
    expect(formatDuration(172800)).toBe('2.0 d');
  });
});

const agent = (name: string, merged: number | null) =>
  ({ name, agentId: name, mergedTasks: { value: merged, runIds: [] } }) as unknown as AgentMetrics;

describe('sortAgents', () => {
  const agents = [agent('b', null), agent('a', 2), agent('c', 0)];
  const names = (rows: AgentMetrics[]) => rows.map((r) => r.name).join();
  it('puts no data last in both directions', () => {
    expect(names(sortAgents(agents, 'mergedTasks', 'ascending'))).toBe('c,a,b');
    expect(names(sortAgents(agents, 'mergedTasks', 'descending'))).toBe('a,c,b');
  });
  it('sorts by name', () => {
    expect(names(sortAgents(agents, 'name', 'descending'))).toBe('c,b,a');
  });
});

describe('fillDays', () => {
  it('fills missing days with zeros in the report time zone, across a DST change', () => {
    const day = { day: '2026-10-25', completed: 2, failed: 1, interrupted: 0 };
    // [Oct 24 00:00, Oct 27 00:00) Berlin; Oct 25 has 25 hours.
    const days = fillDays([day], '2026-10-23T22:00:00Z', '2026-10-26T23:00:00Z', 'Europe/Berlin');
    expect(days.map((d) => d.day)).toEqual(['2026-10-24', '2026-10-25', '2026-10-26']);
    expect(days[1]).toBe(day);
    expect(days[0]).toEqual({ day: '2026-10-24', completed: 0, failed: 0, interrupted: 0 });
  });
});
