'use client';

/** A small group of mutually exclusive choices that filters what is below it. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string; count?: number }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="tabs-list">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className="tabs-trigger"
          data-state={o.value === value ? 'active' : undefined}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
          {o.count !== undefined && <span className="tabs-count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}
