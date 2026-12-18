'use client';
import { SelectField } from '../ui/select-field';
import { label } from '../shell/lib/format';
import { OPEN, type InstanceRow } from './instances-table';

type Row = Record<string, any>;

/** #129: which instance's path the diagram shows; open ones first, then the latest ended ones. */
export function InstancePicker(props: {
  instances: InstanceRow[];
  tasks: Row[];
  value: string;
  onChange: (id: string) => void;
}) {
  const newest = [...props.instances].reverse();
  const open = newest.filter((i) => OPEN.includes(i.status));
  const ended = newest.filter((i) => !OPEN.includes(i.status)).slice(0, 20);
  const text = (i: InstanceRow) =>
    `${props.tasks.find((t) => t.id === i.taskId)?.title ?? 'Unknown task'} · ${label(i.status)}`;
  return (
    <SelectField
      aria-label="Show the path of"
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
    >
      <option value="">No instance</option>
      {open.length > 0 && (
        <optgroup label="Open">
          {open.map((i) => (
            <option key={i.id} value={i.id}>
              {text(i)}
            </option>
          ))}
        </optgroup>
      )}
      {ended.length > 0 && (
        <optgroup label="Ended">
          {ended.map((i) => (
            <option key={i.id} value={i.id}>
              {text(i)}
            </option>
          ))}
        </optgroup>
      )}
    </SelectField>
  );
}
