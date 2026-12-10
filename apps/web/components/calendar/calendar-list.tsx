'use client';
import { agendaGroups, sameDay } from './calendar-model';
import { dayKey, ItemCard, todayClass, type GridProps } from './calendar-grid';

function ItemList({ items, tint }: Pick<GridProps, 'items' | 'tint'>) {
  return (
    <ul className="flex flex-col gap-1">
      {items.map((i) => (
        <li key={i.key}>
          <ItemCard item={i} tint={tint} />
        </li>
      ))}
    </ul>
  );
}

const emptyLine = (text: string) => <p className="py-2 text-sm text-faint">{text}</p>;

const DayHeading = ({ day, today }: { day: Date; today: Date }) => (
  <h3 className={`mb-1 text-sm font-medium ${todayClass(day, today)}`}>
    {day.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}
    {sameDay(day, today) && <span className="subtle"> · Today</span>}
  </h3>
);

/** The anchor day as a time-ordered list (items arrive sorted). */
export function DayList({ days, items, tint, today }: GridProps) {
  const onDay = items.filter((i) => sameDay(i.at, days[0]));
  return (
    <div className="p-3" data-day={dayKey(days[0])}>
      <DayHeading day={days[0]} today={today} />
      {onDay.length ? <ItemList items={onDay} tint={tint} /> : emptyLine('Nothing on this day.')}
    </div>
  );
}

/** The agenda's days with items, each under its own heading; empty days are left out. */
export function AgendaList({ days, items, tint, today }: GridProps) {
  const groups = agendaGroups(days, items);
  if (!groups.length) return <div className="p-3">{emptyLine('Nothing in these 14 days.')}</div>;
  return (
    <ul className="flex flex-col gap-3 p-3" aria-label="Agenda">
      {groups.map(({ day, items: onDay }) => (
        <li key={dayKey(day)} data-day={dayKey(day)}>
          <DayHeading day={day} today={today} />
          <ItemList items={onDay} tint={tint} />
        </li>
      ))}
    </ul>
  );
}
