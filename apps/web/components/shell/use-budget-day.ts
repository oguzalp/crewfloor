'use client';
import { BUDGET_TIME_ZONE } from '@crewfloor/shared';
import { useWorkspace } from './workspace';

const day = new Intl.DateTimeFormat('en-CA', { timeZone: BUDGET_TIME_ZONE });

/** Today as YYYY-MM-DD in the budget time zone: a refetch key, so "today" moves on at midnight. */
export function useBudgetDay() {
  const { now } = useWorkspace();
  return now ? day.format(now) : '';
}
