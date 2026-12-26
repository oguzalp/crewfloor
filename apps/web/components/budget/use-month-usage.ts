'use client';
import { useEffect, useState } from 'react';
import { BUDGET_TIME_ZONE, type UsageQuery, type UsageReport } from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';
import { berlinMonthStart } from './budget-math';

/** GET /usage for runs created since 00:00 Berlin on the 1st. */
export function useMonthUsage(groupBy: UsageQuery['groupBy']) {
  const { request } = useWorkspace();
  const [report, setReport] = useState<UsageReport | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const from = encodeURIComponent(berlinMonthStart(new Date()).toISOString());
    request(
      `/usage?groupBy=${groupBy}&from=${from}&tz=${encodeURIComponent(BUDGET_TIME_ZONE)}`,
    ).then(setReport, (e: Error) => setError(e.message));
  }, [request, groupBy]);
  return { report, error };
}
