'use client';
import { Loader2 } from 'lucide-react';
import { Field } from '../../shell/common';
import { SelectField } from '../../ui/select-field';
import type { RunnerQuery } from './use-runner-query';

export type Choice = { id: string; name: string };

/** Spinner, error with a retry, or a note that the tracker has more than are listed. */
export function QueryState({ query }: { query: RunnerQuery }) {
  if (query.loading)
    return (
      <small role="status">
        <Loader2 size={13} className="spin" /> Asking the runner…
      </small>
    );
  if (query.error)
    return (
      <small className="error-text" role="alert">
        {query.error}{' '}
        <button type="button" className="text-button" onClick={query.retry}>
          Try again
        </button>
      </small>
    );
  return query.truncated ? <small>The tracker has more than are listed here.</small> : null;
}

/**
 * A saved value stays selectable while the list loads, fails or no longer holds it. Trackers allow
 * two labels or tags of one name, which is the value, so each is listed once.
 */
const withSaved = (items: Choice[], saved: string[]) => {
  const choices = new Map(items.map((x) => [x.id, x]));
  const missing = saved.filter((v) => v && !choices.has(v)).map((v) => ({ id: v, name: v }));
  return [...missing, ...choices.values()];
};

export function Pick({
  label,
  value,
  items,
  none,
  query,
  hint,
  onChange,
}: {
  label: string;
  value: string;
  items: Choice[];
  /** Label of the empty choice; without it the field starts unpicked. */
  none?: string;
  query?: RunnerQuery;
  hint?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="pick">
      <Field label={label} hint={hint}>
        <SelectField value={value} onChange={(e) => onChange(e.target.value)}>
          {none !== undefined && <option value="">{none}</option>}
          {withSaved(items, [value]).map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </SelectField>
      </Field>
      {query && <QueryState query={query} />}
    </div>
  );
}

export function CheckList({
  label,
  values,
  items,
  query,
  onChange,
}: {
  label: string;
  values: string[];
  items: Choice[];
  query: RunnerQuery;
  onChange: (values: string[]) => void;
}) {
  const choices = withSaved(items, values);
  return (
    <fieldset className="skill-choices check-list">
      <legend>{label}</legend>
      {choices.map((x) => (
        <label key={x.id}>
          <input
            type="checkbox"
            checked={values.includes(x.id)}
            onChange={(e) =>
              onChange(e.target.checked ? [...values, x.id] : values.filter((v) => v !== x.id))
            }
          />
          {x.name}
        </label>
      ))}
      {!choices.length && !query.loading && !query.error && <p>None in the tracker.</p>}
      <QueryState query={query} />
    </fieldset>
  );
}
