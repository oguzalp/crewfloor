'use client';
import { useState } from 'react';
import { Field } from '../shell/common';
import { SelectField } from '../ui/select-field';

type Row = Record<string, any>;

/** Which tasks a backlog takes: a source (or all), a milestone and a label. */
export function BacklogFilterFields({ sources }: { sources: Row[] }) {
  const [sourceId, setSourceId] = useState('');
  // #70: local tasks have no milestone; only the label filter applies to them.
  const local = sources.find((s) => s.id === sourceId)?.kind === 'local';
  return (
    <>
      <Field label="Tasks">
        <SelectField
          name="sourceId"
          aria-label="Task source"
          onChange={(e) => setSourceId(e.target.value)}
        >
          {/* #93: every task on the board, local and imported. */}
          <option value="">All tasks</option>
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
      </Field>
      <div className="form-row">
        {!local && (
          <Field label="Milestone number">
            <input name="milestone" type="number" min={1} placeholder="Any" />
          </Field>
        )}
        <Field label="Label">
          <input name="label" maxLength={50} placeholder="Any" />
        </Field>
      </div>
    </>
  );
}
