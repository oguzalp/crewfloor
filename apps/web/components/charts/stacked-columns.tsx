'use client';
import {
  Bar,
  BarChart,
  BarStack,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ChartSeries } from './chart-data';
import { ChartLegend, ChartTooltip, axisTick } from './chart-parts';

export interface StackedColumnsProps {
  /** What the chart shows, for screen readers; arrow keys read out one column at a time. */
  summary: string;
  columns: { label: string; title: string }[];
  series: ChartSeries[];
  format: (value: number) => string;
  tick: (value: number) => string;
  wholeNumbers?: boolean;
}

/** One column per bucket, split by series; hover or the arrow keys list every part. */
export default function StackedColumns(p: StackedColumnsProps) {
  const data = p.columns.map((c, i) => ({
    ...c,
    i,
    total: p.series.reduce((sum, s) => sum + s.values[i], 0),
  }));
  const rows = (i: number) => [
    { label: 'Total', value: p.format(data[i].total) },
    ...p.series
      .filter((s) => s.values[i] > 0)
      .reverse()
      .map((s) => ({ label: s.label, value: p.format(s.values[i]), color: s.color })),
  ];
  return (
    <div>
      <ResponsiveContainer width="100%" height={260}>
        <BarChart
          data={data}
          margin={{ top: 8, right: 0, bottom: 0, left: 0 }}
          title={p.summary}
          accessibilityLayer
        >
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis
            dataKey="label"
            tick={axisTick}
            tickLine={false}
            axisLine={{ stroke: 'var(--line2)' }}
            minTickGap={16}
            interval="preserveEnd"
          />
          <YAxis
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            width={52}
            tickCount={p.wholeNumbers ? 5 : 4}
            tickFormatter={p.tick}
            allowDecimals={!p.wholeNumbers}
          />
          <Tooltip
            isAnimationActive={false}
            cursor={{ fill: 'var(--text)', fillOpacity: 0.06 }}
            content={({ active, payload }) => {
              const at = payload?.[0]?.payload as (typeof data)[number] | undefined;
              return active && at ? <ChartTooltip title={at.title} rows={rows(at.i)} /> : null;
            }}
          />
          <BarStack stackId="all" radius={[4, 4, 0, 0]}>
            {p.series.map((s) => (
              <Bar
                key={s.id}
                dataKey={(d: { i: number }) => s.values[d.i]}
                name={s.label}
                fill={s.color}
                // The card's own colour as an outline leaves a gap between the parts.
                stroke="var(--panel)"
                strokeWidth={1.5}
                maxBarSize={24}
                isAnimationActive={false}
              />
            ))}
          </BarStack>
        </BarChart>
      </ResponsiveContainer>
      <ChartLegend items={p.series} />
    </div>
  );
}
