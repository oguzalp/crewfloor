'use client';
import { notificationEvents, type NotificationEvent } from '@crewfloor/shared';
import { eventLabels } from './notifications';

/** The checkboxes for what a channel tells about: a form's fields, or saved on every change. */
export function NotificationEvents({
  legend,
  value,
  onChange,
}: {
  legend: string;
  value: NotificationEvent[];
  onChange?: (events: NotificationEvent[]) => void;
}) {
  const bound = (event: NotificationEvent) =>
    onChange
      ? {
          checked: value.includes(event),
          onChange: () =>
            onChange(notificationEvents.filter((e) => value.includes(e) !== (e === event))),
        }
      : { defaultChecked: value.includes(event) };
  return (
    <fieldset className="flex flex-col gap-2 text-sm">
      <legend className="mb-2 font-medium">{legend}</legend>
      {notificationEvents.map((event) => (
        <label key={event} className="flex items-start gap-3">
          <input
            type="checkbox"
            name="events"
            value={event}
            className="mt-0.5 size-4 accent-accent"
            {...bound(event)}
          />
          <span className="flex flex-col">
            {eventLabels[event].label}
            <span className="text-muted">{eventLabels[event].hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
