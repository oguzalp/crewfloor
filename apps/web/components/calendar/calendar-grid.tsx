'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { departmentColor } from '../shell/lib/format';
import { sameDay, type CalendarItem, type CalendarView } from './calendar-model';

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const MONTH_CELL_LIMIT = 3;
/** Items shown in one hour of the week view before a "+N more" button (#189). */
const HOUR_CELL_LIMIT = 2;
export const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// 24-hour, like the hour column, whatever the browser's locale prefers.
const time = (d: Date) =>
  d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export type Tint = (agentId: string | null) => string;

/** Builds the department tint from the snapshot; unknown agents and departments fall back to grey. */
export function tintFor(agents: Record<string, any>[], departments: Record<string, any>[]): Tint {
  return (agentId) => {
    const agent = agents.find((a) => a.id === agentId);
    const department = departments.find((d) => d.id === agent?.departmentId);
    return departmentColor(department?.name ?? 'shared');
  };
}

export function ItemCard({ item, tint }: { item: CalendarItem; tint: Tint }) {
  const color = tint(item.agentId);
  const label = item.kind === 'routine' ? 'Routine' : item.kind === 'once' ? 'One-time' : 'Run';
  return (
    <Link
      href={item.href}
      data-kind={item.kind}
      title={`${label}: ${item.title} · ${time(item.at)}`}
      className={`block truncate rounded-control border px-1.5 py-0.5 text-xs ${item.kind === 'routine' ? 'border-dashed' : 'border-solid'}`}
      style={{
        borderColor: color,
        background: `color-mix(in srgb, ${color} ${item.kind === 'routine' ? 8 : 18}%, transparent)`,
      }}
    >
      <span className="tabular-nums text-faint">{time(item.at)}</span> {item.title}
    </Link>
  );
}

export type GridProps = { days: Date[]; items: CalendarItem[]; tint: Tint; today: Date };
export const todayClass = (d: Date, today: Date) => (sameDay(d, today) ? 'text-accent' : '');

function WeekGrid({ days, items, tint, today }: GridProps) {
  // Hour cells the user opened past HOUR_CELL_LIMIT, keyed "<day>@<hour>".
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  // Opens on the working day: an hour before now, not on midnight.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = scroller.current;
    const row = box?.querySelector<HTMLElement>(
      `[data-hour="${Math.max(0, new Date().getHours() - 1)}"]`,
    );
    if (box && row) box.scrollTop = row.offsetTop - 32; // below the sticky day row
  }, []);
  return (
    <div ref={scroller} className="relative max-h-[640px] overflow-auto">
      <div className="grid grid-cols-[3.5rem_repeat(7,minmax(0,1fr))] text-sm">
        <div />
        {days.map((d) => (
          <div
            key={dayKey(d)}
            className={`sticky top-0 border-b border-line bg-panel p-1 font-medium ${todayClass(d, today)}`}
          >
            {d.toLocaleDateString([], { weekday: 'short', day: 'numeric' })}
          </div>
        ))}
        {HOURS.map((h) => (
          <div key={h} className="contents">
            <div className="border-b border-line p-1 text-faint">
              {String(h).padStart(2, '0')}:00
            </div>
            {days.map((d) => (
              <div
                key={dayKey(d)}
                data-day={dayKey(d)}
                data-hour={h}
                className="flex min-h-8 flex-col gap-0.5 border-b border-l border-line p-0.5"
              >
                <HourCell
                  items={items.filter((i) => sameDay(i.at, d) && i.at.getHours() === h)}
                  tint={tint}
                  open={open.has(`${dayKey(d)}@${h}`)}
                  onToggle={() => toggle(`${dayKey(d)}@${h}`)}
                />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function HourCell({
  items,
  tint,
  open,
  onToggle,
}: {
  items: CalendarItem[];
  tint: Tint;
  open: boolean;
  onToggle: () => void;
}) {
  const hidden = items.length - HOUR_CELL_LIMIT;
  return (
    <>
      {(open ? items : items.slice(0, HOUR_CELL_LIMIT)).map((i) => (
        <ItemCard key={i.key} item={i} tint={tint} />
      ))}
      {hidden > 0 && (
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="rounded-control px-1.5 text-left text-xs text-muted hover:bg-panel-2 hover:text-text"
        >
          {open ? 'Show less' : `+${hidden} more`}
        </button>
      )}
    </>
  );
}

function MonthGrid({ days, items, tint, today, month }: GridProps & { month: number }) {
  return (
    <div className="grid grid-cols-7 text-sm">
      {days.slice(0, 7).map((d) => (
        <div key={d.getDay()} className="border-b border-line p-1 font-medium">
          {d.toLocaleDateString([], { weekday: 'short' })}
        </div>
      ))}
      {days.map((d) => {
        const onDay = items.filter((i) => sameDay(i.at, d));
        return (
          <div
            key={dayKey(d)}
            data-day={dayKey(d)}
            className={`flex min-h-24 flex-col gap-0.5 border-b border-l border-line p-1 ${d.getMonth() === month ? '' : 'opacity-50'}`}
          >
            <span className={todayClass(d, today) || 'text-faint'}>{d.getDate()}</span>
            {onDay.slice(0, MONTH_CELL_LIMIT).map((i) => (
              <ItemCard key={i.key} item={i} tint={tint} />
            ))}
            {onDay.length > MONTH_CELL_LIMIT && (
              <span className="text-faint">+{onDay.length - MONTH_CELL_LIMIT} more</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function CalendarGrid({
  view,
  anchor,
  ...grid
}: GridProps & { view: CalendarView; anchor: Date }) {
  return view === 'week' ? (
    <WeekGrid {...grid} />
  ) : (
    <MonthGrid {...grid} month={anchor.getMonth()} />
  );
}
