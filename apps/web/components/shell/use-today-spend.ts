'use client';
import { useEffect, useState } from 'react';
import type { UsageSeriesReport } from '@crewfloor/shared';
import { usd } from './lib/format';
import { useBudgetDay } from './use-budget-day';
import { useWorkspace } from './workspace';

export type TodaySpend = {
  totalUsd: number;
  /** The part of the total from local sign-in runs, priced as if they used an API key. */
  estimatedUsd: number;
  unpricedRows: number;
  unknownRuns: number;
  /** The total misses data: usage without a cost, or runs that reported none. */
  partial: boolean;
};

/** Today's figures from a one-day usage series, the same numbers as the Usage chart's last column. */
export function todaySpend({ total, unknownRuns }: UsageSeriesReport): TodaySpend {
  return {
    totalUsd: total.costUsd,
    estimatedUsd: total.estimatedCostUsd,
    unpricedRows: total.unpricedRows,
    unknownRuns,
    partial: total.unpricedRows > 0 || unknownRuns > 0,
  };
}

/** Top-bar tooltip: what the figure counts and, when partial, what it misses. */
export function spendTooltip(spend: TodaySpend | null) {
  if (!spend) return "Today's spend is unavailable";
  const estimated =
    spend.estimatedUsd > 0
      ? `, including ${usd(spend.estimatedUsd)} estimated for local sign-in runs`
      : '';
  const missing = [
    spend.unknownRuns > 0 && `${spend.unknownRuns} runs with unknown usage`,
    spend.unpricedRows > 0 && `${spend.unpricedRows} usage rows unpriced`,
  ].filter(Boolean);
  return missing.length
    ? `Cost today${estimated}. Not counted: ${missing.join(', ')}. The total is a lower bound.`
    : `Cost today${estimated}`;
}

/** Today's spend (the charts' day); null while loading or after a failed fetch. */
export function useTodaySpend() {
  const { request, snapshot } = useWorkspace();
  const [spend, setSpend] = useState<TodaySpend | null>(null);
  const day = useBudgetDay();
  // Refetch when a run starts or changes status and at midnight, not on every snapshot refresh.
  const runSignature = snapshot.runs.map((r) => `${r.id}:${r.status}`).join(',');
  useEffect(() => {
    let current = true;
    request('/usage/series?by=runtime&bucket=day&count=1').then(
      (report: UsageSeriesReport) => current && setSpend(todaySpend(report)),
      () => current && setSpend(null),
    );
    return () => {
      current = false;
    };
  }, [request, runSignature, day]);
  return spend;
}
