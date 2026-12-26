'use client';
import { useEffect, useState } from 'react';
import type { UsageBucket, UsageSeriesQuery, UsageSeriesReport } from '@crewfloor/shared';
import { assignSlots, groupId, topGroups, type Slots } from '../charts/chart-data';
import { useRunChanges } from '../shell/use-run-changes';
import { useWorkspace } from '../shell/workspace';

/**
 * GET /usage/series, refetched when a run ends. The last report stays while the next one loads.
 * `by: null` asks for nothing.
 */
export function useUsageSeries(
  by: UsageSeriesQuery['by'] | null,
  bucket: UsageBucket,
  count?: number,
) {
  const { request } = useWorkspace();
  const [state, setState] = useState<{ report: UsageSeriesReport | null; slots: Slots }>({
    report: null,
    slots: {},
  });
  const [error, setError] = useState('');
  const changes = useRunChanges();
  useEffect(() => {
    if (!by) return;
    // A slower answer for an earlier choice must not overwrite the current one.
    let stale = false;
    request(`/usage/series?by=${by}&bucket=${bucket}${count ? `&count=${count}` : ''}`).then(
      (report: UsageSeriesReport) => {
        if (stale) return;
        setState((s) => ({
          report,
          // An agent keeps its colour when the period changes.
          slots: assignSlots(
            s.report?.by === report.by ? s.slots : {},
            topGroups(report.groups).map(groupId),
          ),
        }));
        setError('');
      },
      (e: Error) => !stale && setError(e.message),
    );
    return () => {
      stale = true;
    };
  }, [request, by, bucket, count, changes]);
  const { report, slots } = state;
  const loading = !!by && !error && (report?.by !== by || report.bucket !== bucket);
  return { report, slots, error, loading };
}
