'use client';
import { SelectField } from '../ui/select-field';
import { label } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { finishedLabel, OPEN, type InstanceRow } from './instance-model';
import type { PathChoice } from './use-chosen-instance';

/** #129: which task's path the diagram shows; open ones first, then the last finished ones. */
export function InstancePicker(props: {
  open: InstanceRow[];
  recent: PathChoice[];
  /** The one shown, which may be older than the recent ones. */
  chosen?: InstanceRow;
  onChange: (id: string) => void;
}) {
  const { snapshot } = useWorkspace();
  const { chosen } = props;
  const title = (i: InstanceRow) =>
    snapshot.tasks.find((t) => t.id === i.taskId)?.title ?? 'Earlier task';
  const known = !chosen || [...props.open, ...props.recent].some((i) => i.id === chosen.id);
  const older = known || OPEN.includes(chosen.status) ? [] : [{ ...chosen, title: title(chosen) }];
  const finished: PathChoice[] = [...older, ...props.recent];
  return (
    <SelectField
      aria-label="Show the path of"
      className="tasks-goal"
      value={chosen?.id ?? ''}
      onChange={(e) => props.onChange(e.target.value)}
    >
      <option value="">No task chosen</option>
      {props.open.length > 0 && (
        <optgroup label="Open">
          {[...props.open].reverse().map((i) => (
            <option key={i.id} value={i.id}>
              {`${title(i)} · ${label(i.status)}`}
            </option>
          ))}
        </optgroup>
      )}
      {finished.length > 0 && (
        <optgroup label="Finished">
          {finished.map((i) => (
            <option key={i.id} value={i.id}>
              {`${i.title} · ${finishedLabel(i.status)}`}
            </option>
          ))}
        </optgroup>
      )}
    </SelectField>
  );
}
