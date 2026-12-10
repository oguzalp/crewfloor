import { Plus, X } from 'lucide-react';
import type { RefRow } from './mcp-format';

/** Editable `name → host env var` rows; only the variable's name is stored, never its value. */
export function RefRows({
  label,
  rows,
  onChange,
  namePlaceholder,
  error,
}: {
  label: string;
  rows: RefRow[];
  onChange: (rows: RefRow[]) => void;
  namePlaceholder: string;
  error?: string;
}) {
  const update = (i: number, row: RefRow) => onChange(rows.map((r, j) => (j === i ? row : r)));
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
      <legend className="mb-2 text-label font-medium">{label}</legend>
      {rows.map(([name, ref], i) => (
        <div key={i} className="flex items-center gap-2">
          <input
            aria-label={`${label} name ${i + 1}`}
            className="font-mono"
            value={name}
            spellCheck={false}
            placeholder={namePlaceholder}
            onChange={(e) => update(i, [e.target.value, ref])}
          />
          <span aria-hidden="true">→</span>
          <input
            aria-label={`${label} host variable ${i + 1}`}
            className="font-mono"
            value={ref}
            spellCheck={false}
            autoComplete="off"
            placeholder="HOST_ENV_VAR"
            onChange={(e) => update(i, [name, e.target.value])}
          />
          <button
            type="button"
            className="icon-button"
            aria-label={`Remove ${label} row ${i + 1}`}
            onClick={() => onChange(rows.filter((_, j) => j !== i))}
          >
            <X size={14} />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="text-button teal self-start"
        onClick={() => onChange([...rows, ['', '']])}
      >
        <Plus size={14} /> Add {label.toLowerCase()}
      </button>
      {error && <small className="error-text">{error}</small>}
    </fieldset>
  );
}
