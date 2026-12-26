'use client';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { usd } from '../shell/lib/format';
import { usdTick } from './chart-data';
import { ChartLegend, ChartTooltip, axisTick } from './chart-parts';

export interface RunningTotalProps {
  summary: string;
  /** Totals up to and including each day of the month; `current` stops today. */
  current: { label: string; values: number[] };
  previous: { label: string; values: number[] };
  limitUsd?: number;
}

const NOW = 'var(--accent)';
const BEFORE = 'var(--chart-other)';

/** This month's spend adding up day by day, against last month and the limit. */
export default function RunningTotal({ summary, current, previous, limitUsd }: RunningTotalProps) {
  const days = Math.max(current.values.length, previous.values.length, 28);
  const data = Array.from({ length: days }, (_, i) => ({
    day: i + 1,
    current: current.values[i],
    previous: previous.values[i],
  }));
  const rows = (d: (typeof data)[number]) => [
    ...(d.current === undefined
      ? []
      : [{ label: current.label, value: usd(d.current), color: NOW }]),
    ...(d.previous === undefined
      ? []
      : [{ label: previous.label, value: usd(d.previous), color: BEFORE }]),
    ...(limitUsd === undefined ? [] : [{ label: 'Limit', value: usd(limitUsd) }]),
  ];
  const line = { type: 'linear', strokeWidth: 2, isAnimationActive: false } as const;
  return (
    <div>
      <ResponsiveContainer width="100%" height={230}>
        <ComposedChart
          data={data}
          margin={{ top: 16, right: 8, bottom: 0, left: 0 }}
          title={summary}
          accessibilityLayer
        >
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis
            dataKey="day"
            tick={axisTick}
            tickLine={false}
            axisLine={{ stroke: 'var(--line2)' }}
            ticks={[1, 8, 15, 22, 29].filter((d) => d <= days)}
          />
          <YAxis
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            width={52}
            tickFormatter={usdTick}
          />
          <Tooltip
            isAnimationActive={false}
            cursor={{ stroke: 'var(--line2)' }}
            content={({ active, payload }) => {
              const at = payload?.[0]?.payload as (typeof data)[number] | undefined;
              return active && at ? <ChartTooltip title={`Day ${at.day}`} rows={rows(at)} /> : null;
            }}
          />
          <Line {...line} dataKey="previous" stroke={BEFORE} dot={false} />
          <Area {...line} dataKey="current" stroke={NOW} fill={NOW} fillOpacity={0.1} />
          {limitUsd !== undefined && (
            <ReferenceLine
              y={limitUsd}
              ifOverflow="extendDomain"
              stroke="var(--muted)"
              strokeWidth={1.5}
              strokeDasharray="6 4"
              label={{
                value: `Limit ${usdTick(limitUsd)}`,
                position: 'insideBottomLeft',
                fill: 'var(--muted)',
                fontSize: 12,
              }}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
      <ChartLegend
        items={[
          { label: current.label, color: NOW },
          { label: previous.label, color: BEFORE },
        ]}
      />
    </div>
  );
}
