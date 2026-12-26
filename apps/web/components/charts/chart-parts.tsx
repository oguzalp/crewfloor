import type { ReactNode } from 'react';

export const axisTick = { fill: 'var(--muted)', fontSize: 12 };

export function ChartTooltip({
  title,
  rows,
}: {
  title: string;
  rows: { label: string; value: string; color?: string }[];
}) {
  return (
    <div className="min-w-44 rounded-control border border-line-2 bg-panel px-3 py-2 text-xs shadow-md">
      <p className="mb-1 text-muted">{title}</p>
      {rows.map((r) => (
        <p key={r.label} className="flex items-center gap-2">
          {r.color && (
            <span aria-hidden className="h-0.5 w-3 rounded-pill" style={{ background: r.color }} />
          )}
          <span>{r.label}</span>
          <span className="ml-auto pl-4 font-medium tabular-nums">{r.value}</span>
        </p>
      ))}
    </div>
  );
}

export function ChartLegend({ items }: { items: { label: ReactNode; color: string }[] }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {items.map((x) => (
        <li key={x.color} className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: x.color }} />
          {x.label}
        </li>
      ))}
    </ul>
  );
}

/** A number's course over the period; decorative, the number stands beside it. */
export function TrendLine({ values }: { values: number[] }) {
  const max = Math.max(...values) || 1;
  const points = values.map(
    (v, i) => `${(i * 100) / Math.max(1, values.length - 1)},${26 - (24 * v) / max}`,
  );
  return (
    <svg
      aria-hidden
      viewBox="0 0 100 28"
      preserveAspectRatio="none"
      className="mt-1 h-7 w-full"
      fill="none"
    >
      <polyline
        points={points.join(' ')}
        className="stroke-accent"
        strokeWidth={2}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** One headline number with a line of context. */
export function Figure({
  label,
  value,
  note,
  trend,
}: {
  label: string;
  value: string;
  note: string;
  trend?: number[];
}) {
  return (
    <section className="panel min-w-0 px-4 py-3" aria-label={label}>
      <p className="text-sm text-muted">{label}</p>
      <p className="text-xl font-semibold sm:text-2xl">{value}</p>
      <p className="text-xs text-muted">{note}</p>
      {trend && <TrendLine values={trend} />}
    </section>
  );
}

export const figureGrid = 'grid grid-cols-2 gap-4 xl:grid-cols-4';
/** While a new period loads, the old numbers stay, dimmed. */
export const dimmed = (loading: boolean) =>
  `flex flex-col gap-4 transition-opacity ${loading ? 'opacity-50' : ''}`;
