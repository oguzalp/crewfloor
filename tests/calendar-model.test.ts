import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import {
  agendaGroups,
  calendarItems,
  projectSchedules,
  stepAnchor,
  visibleDays,
} from '../apps/web/components/calendar/calendar-model';

// The grid uses browser local time; pin it to Berlin so day and hour cells are deterministic.
const previousTz = process.env.TZ;
beforeAll(() => {
  process.env.TZ = 'Europe/Berlin';
});
afterAll(() => {
  process.env.TZ = previousTz;
});

const routine = {
  id: 's1',
  name: 'Weekday triage',
  enabled: true,
  agentId: 'a1',
  data: { kind: 'cron', cron: '0 9 * * 1-5', timezone: 'Europe/Berlin', launch: {} },
};

describe('visibleDays', () => {
  it('starts the week on Monday and covers whole weeks of the month', () => {
    const week = visibleDays(new Date(2027, 2, 3), 'week');
    expect(week).toHaveLength(7);
    expect(week[0].getDay()).toBe(1);
    expect(week[0].getDate()).toBe(1);
    // March 2027 starts on a Monday and spans five weeks.
    const month = visibleDays(new Date(2027, 2, 15), 'month');
    expect(month).toHaveLength(35);
    expect(month[34].getDate()).toBe(4);
  });
  it('keeps local midnights across the spring DST change', () => {
    const week = visibleDays(new Date(2027, 2, 29), 'week');
    expect(week.map((d) => d.getHours())).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });
  it('shows the anchor day alone, and 14 agenda days from the anchor across DST', () => {
    const day = visibleDays(new Date(2027, 2, 28, 15), 'day');
    expect(day.map((d) => [d.getDate(), d.getHours()])).toEqual([[28, 0]]);
    // 21 March to 3 April 2027 spans the 28 March spring change.
    const agenda = visibleDays(new Date(2027, 2, 21, 15), 'agenda');
    expect(agenda).toHaveLength(14);
    expect(agenda.every((d) => d.getHours() === 0)).toBe(true);
    expect(agenda.at(-1)!.getDate()).toBe(3);
  });
  it('steps one day, 14 agenda days, or a month', () => {
    const anchor = new Date(2027, 2, 27);
    expect(stepAnchor(anchor, 'day', 1).getDate()).toBe(28);
    expect(stepAnchor(anchor, 'agenda', -1).getDate()).toBe(13);
    expect(stepAnchor(anchor, 'month', 1).getMonth()).toBe(3);
  });
});

describe('agendaGroups', () => {
  it('groups items by day and leaves out days without items', () => {
    const days = visibleDays(new Date(2027, 2, 1), 'agenda');
    const at = (d: number, h: number) => ({
      key: `${d}-${h}`,
      kind: 'run' as const,
      title: 't',
      at: new Date(2027, 2, d, h),
      href: '/runs/x',
      agentId: null,
    });
    const groups = agendaGroups(days, [at(2, 9), at(2, 14), at(5, 8)]);
    expect(groups.map((g) => [g.day.getDate(), g.items.length])).toEqual([
      [2, 2],
      [5, 1],
    ]);
    expect(agendaGroups(days, [])).toEqual([]);
  });
});

describe('projectSchedules', () => {
  it('projects weekday 09:00 Berlin occurrences from now into the right local cells', () => {
    const now = new Date('2027-03-02T12:00:00Z');
    const items = projectSchedules([routine], new Date(2027, 2, 1), new Date(2027, 2, 8), now);
    // Monday 1 March and the morning of the 2nd are past; Wed–Fri remain.
    expect(items.map((i) => [i.at.getDate(), i.at.getHours()])).toEqual([
      [3, 9],
      [4, 9],
      [5, 9],
    ]);
    expect(items[0]).toMatchObject({ kind: 'routine', href: '#schedule-s1', agentId: 'a1' });
  });
  it('stops 30 days after now and ignores paused and one-time schedules', () => {
    const now = new Date('2027-03-01T00:00:00Z');
    const items = projectSchedules(
      [
        routine,
        { ...routine, id: 's2', enabled: false },
        { ...routine, id: 's3', data: { kind: 'once' } },
      ],
      now,
      new Date('2027-06-01T00:00:00Z'),
      now,
    );
    expect(items.every((i) => i.key.startsWith('s1:'))).toBe(true);
    expect(items.at(-1)!.at.getTime()).toBeLessThanOrEqual(now.getTime() + 30 * 86400000);
    expect(items).toHaveLength(22);
  });
});

describe('calendarItems', () => {
  it('places past runs and one-time schedules in the range, sorted', () => {
    const now = new Date('2027-03-10T12:00:00Z');
    const items = calendarItems(
      {
        runs: [
          { id: 'r1', prompt: 'Old', createdAt: '2027-02-01T10:00:00Z' },
          { id: 'r2', prompt: 'Fix', createdAt: '2027-03-09T07:30:00Z', agentId: 'a1' },
        ],
        schedules: [
          {
            id: 'o1',
            name: 'Release',
            enabled: true,
            nextAt: '2027-03-08T16:00:00Z',
            data: { kind: 'once', launch: {} },
          },
        ],
      },
      new Date(2027, 2, 8),
      new Date(2027, 2, 15),
      now,
    );
    expect(items.map((i) => [i.kind, i.at.getDate(), i.at.getHours(), i.href])).toEqual([
      ['once', 8, 17, '#schedule-o1'],
      ['run', 9, 8, '/runs/r2'],
    ]);
  });
});
