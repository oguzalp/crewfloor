'use client';
import type { Runner } from '@crewfloor/shared';
import { Field } from '../shell/common';
import { SelectField } from '../ui/select-field';

/** The runner of a project that is being added; hidden while there is only one. */
export function RunnerSelect({
  runners,
  value,
  onChange,
}: {
  runners: Runner[];
  value: string;
  onChange: (id: string) => void;
}) {
  if (runners.length < 2) return null;
  return (
    <Field label="Runner" hint="The machine whose runner works in this folder.">
      <SelectField name="runnerId" value={value} onChange={(e) => onChange(e.target.value)}>
        {runners.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </SelectField>
    </Field>
  );
}
