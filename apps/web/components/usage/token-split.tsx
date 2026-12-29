import type { UsageTotals } from '@crewfloor/shared';
import { compactNumber } from '../charts/chart-data';
import { ChartLegend } from '../charts/chart-parts';

const kinds = [
  { key: 'cacheReadTokens', label: 'Cache read', color: 'var(--chart-2)' },
  { key: 'cacheWriteTokens', label: 'Cache write', color: 'var(--chart-4)' },
  { key: 'inputTokens', label: 'Input', color: 'var(--chart-1)' },
  { key: 'outputTokens', label: 'Output', color: 'var(--chart-3)' },
] as const;

/** Cache reads are far cheaper than input, so a large share of them is good. */
export function TokenSplit({ total, period }: { total: UsageTotals; period: string }) {
  if (!total.tokens) return null;
  const share = (n: number) => `${((n / total.tokens) * 100).toFixed(1)} %`;
  return (
    <section className="panel px-4 py-3">
      <h2>Where the tokens go, {period}</h2>
      <div aria-hidden className="mt-3 flex h-2 gap-0.5 overflow-hidden rounded-pill">
        {kinds.map((k) => (
          <span key={k.key} style={{ flexGrow: total[k.key], background: k.color }} />
        ))}
      </div>
      <ChartLegend
        items={kinds.map((k) => ({
          color: k.color,
          label: (
            <span>
              {k.label} <span className="font-medium text-text">{compactNumber(total[k.key])}</span>{' '}
              · {share(total[k.key])}
            </span>
          ),
        }))}
      />
    </section>
  );
}
