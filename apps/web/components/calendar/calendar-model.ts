import { cronOccurrences } from '@crewfloor/shared';

type Row = Record<string, any>;
export type CalendarView = 'day' | 'week' | 'month' | 'agenda';
/** Solid: a run or a one-time schedule. Dashed: a recurring schedule projected forward. */
export type CalendarItem = {
  key: string;
  kind: 'run' | 'once' | 'routine';
  title: string;
  at: Date;
  href: string;
  agentId: string | null;
};

const DAY = 86400000;
/** How far recurring schedules are projected past now. */
export const PROJECTION_DAYS = 30;

/** Local midnight `days` after `date`; setDate keeps DST days at their real length. */
export function addDays(date: Date, days: number) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

/** Days the agenda lists, starting at the anchor day. */
export const AGENDA_DAYS = 14;

/** The days the view shows, in browser local time: the anchor day, a Monday-first week, the month's full weeks, or the agenda's 14 days. */
export function visibleDays(anchor: Date, view: CalendarView) {
  if (view === 'day' || view === 'agenda')
    return Array.from({ length: view === 'day' ? 1 : AGENDA_DAYS }, (_, i) => addDays(anchor, i));
  const start = view === 'week' ? anchor : new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const monday = addDays(start, -((start.getDay() + 6) % 7));
  const monthEnd = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1);
  // Rounded: a DST change makes one day 23 or 25 hours long.
  const monthDays = Math.round((monthEnd.getTime() - monday.getTime()) / DAY);
  const count = view === 'week' ? 7 : Math.ceil(monthDays / 7) * 7;
  return Array.from({ length: count }, (_, i) => addDays(monday, i));
}

/** The anchor one step back or forward: a day, a week, a month or the agenda's 14 days. */
export function stepAnchor(anchor: Date, view: CalendarView, direction: number) {
  if (view === 'month') return new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1);
  return addDays(anchor, direction * { day: 1, week: 7, agenda: AGENDA_DAYS }[view]);
}

/** Agenda groups: each day with its items, days without items left out. */
export const agendaGroups = (days: Date[], items: CalendarItem[]) =>
  days
    .map((day) => ({ day, items: items.filter((i) => sameDay(i.at, day)) }))
    .filter((g) => g.items.length > 0);

export const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

/** Projects each enabled recurring schedule from `now` up to `PROJECTION_DAYS`, clipped to [from, to). */
export function projectSchedules(schedules: Row[], from: Date, to: Date, now: Date) {
  const end = new Date(Math.min(to.getTime() - 1, now.getTime() + PROJECTION_DAYS * DAY));
  const start = new Date(Math.max(from.getTime(), now.getTime()));
  return schedules
    .filter((s) => s.enabled && s.data?.kind === 'cron')
    .flatMap((s) => {
      let dates: Date[] = [];
      try {
        dates = cronOccurrences(s.data.cron, s.data.timezone, start, end, 200);
      } catch {
        // A schedule the API accepted always parses; a damaged row just shows no projection.
      }
      return dates.map<CalendarItem>((at) => ({
        key: `${s.id}:${at.toISOString()}`,
        kind: 'routine',
        title: s.name,
        at,
        href: `#schedule-${s.id}`,
        agentId: s.agentId ?? s.data.launch?.agentId ?? null,
      }));
    });
}

/** Everything in [from, to): runs by creation time, one-time schedules, projected routines. */
export function calendarItems(
  data: { runs: Row[]; schedules: Row[] },
  from: Date,
  to: Date,
  now: Date,
) {
  const inRange = (at: Date) => at >= from && at < to;
  const runs = data.runs
    .map<CalendarItem>((r) => ({
      key: r.id,
      kind: 'run',
      title: r.prompt,
      at: new Date(r.createdAt),
      href: `/runs/${r.id}`,
      agentId: r.agentId ?? null,
    }))
    .filter((i) => inRange(i.at));
  const once = data.schedules
    .filter((s) => s.enabled && s.data?.kind === 'once')
    .map<CalendarItem>((s) => ({
      key: s.id,
      kind: 'once',
      title: s.name,
      at: new Date(s.nextAt),
      href: `#schedule-${s.id}`,
      agentId: s.agentId ?? s.data.launch?.agentId ?? null,
    }))
    .filter((i) => inRange(i.at));
  return [...runs, ...once, ...projectSchedules(data.schedules, from, to, now)].sort(
    (a, b) => a.at.getTime() - b.at.getTime(),
  );
}
