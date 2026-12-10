'use client';
import { useEffect, useState } from 'react';
import type { UsageReport } from '@crewfloor/shared';
import { usd } from './lib/format';
import { useWorkspace } from './workspace';

export type TodaySpend = {
  totalUsd: number;
  estimatedUsd: number;
  unpricedRows: number;
  unknownRuns: number;
  /** The total misses data: estimated (local sign-in) cost, unpriced rows or unknown runs. */
  partial: boolean;
};

/** Recorded cost and missing-data counts from a `groupBy=day` usage report. */
export function todaySpend(report: UsageReport): TodaySpend {
  const sum = (key: 'costUsd' | 'estimatedCostUsd' | 'unpricedRows') =>
    report.groups.reduce((total, g) => total + g[key], 0);
  const estimatedUsd = sum('estimatedCostUsd');
  const unpricedRows = sum('unpricedRows');
  return {
    totalUsd: sum('costUsd'),
    estimatedUsd,
    unpricedRows,
    unknownRuns: report.unknownRuns,
    partial: estimatedUsd > 0 || unpricedRows > 0 || report.unknownRuns > 0,
  };
}

/** Top-bar tooltip: what the figure counts and, when partial, what it misses. */
export function spendTooltip(spend: TodaySpend | null) {
  if (!spend) return "Today's spend is unavailable";
  const missing = [
    spend.unknownRuns > 0 && `${spend.unknownRuns} runs with unknown usage`,
    spend.unpricedRows > 0 && `${spend.unpricedRows} usage rows unpriced`,
    spend.estimatedUsd > 0 && `${usd(spend.estimatedUsd)} estimated (local sign-in) not included`,
  ].filter(Boolean);
  return missing.length
    ? `Recorded cost today; ${missing.join(', ')}. The total is a lower bound.`
    : 'Recorded cost today (since local midnight)';
}

/** Today's spend (local day, browser time zone); null while loading or after a failed fetch. */
export function useTodaySpend() {
  const { request, snapshot } = useWorkspace();
  const [spend, setSpend] = useState<TodaySpend | null>(null);
  // Refetch when a run starts or changes status, not on every snapshot refresh.
  const runSignature = snapshot.runs.map((r) => `${r.id}:${r.status}`).join(',');
  useEffect(() => {
    let current = true;
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const query = new URLSearchParams({
      groupBy: 'day',
      from: midnight.toISOString(),
      to: now.toISOString(),
      tz,
    });
    request(`/usage?${query}`).then(
      (report: UsageReport) => current && setSpend(todaySpend(report)),
      () => current && setSpend(null),
    );
    return () => {
      current = false;
    };
  }, [request, runSignature]);
  return spend;
}
