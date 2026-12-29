'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { BudgetSummary, UsageBucket } from '@crewfloor/shared';
import { QualityTab } from '../metrics/quality-tab';
import { useWorkspace } from '../shell/workspace';
import { Segmented } from '../ui/segmented';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui/tabs';
import { UsageTab } from '../usage/usage-tab';
import type { BudgetTab } from './budget-tab-names';
import { BudgetsTab } from './budgets-tab';

const periods = [
  { value: 'day', label: 'Daily' },
  { value: 'week', label: 'Weekly' },
  { value: 'month', label: 'Monthly' },
] as const;

/** Usage over time, the budgets, and how well agents do; one period switch for the numbers and charts. */
export function BudgetScreen({ initialTab }: { initialTab: BudgetTab }) {
  const { request, now } = useWorkspace();
  const [tab, setTab] = useState<BudgetTab>(initialTab);
  const [bucket, setBucket] = useState<UsageBucket>('day');
  const [budgets, setBudgets] = useState<BudgetSummary[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(
    () =>
      request('/budgets').then(
        (rows: BudgetSummary[]) => {
          setBudgets(rows);
          setError('');
        },
        (e: Error) => setError(e.message),
      ),
    [request],
  );
  // Held and spent refresh on the 5 s tick.
  useEffect(() => void load(), [load, now]);
  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-medium">Budget</h1>
        <Link href="/settings/models" className="text-sm text-accent">
          Models and prices
        </Link>
      </div>
      <Tabs value={tab} onValueChange={(t) => setTab(t as BudgetTab)}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="usage">Usage</TabsTrigger>
            <TabsTrigger value="budgets">Budgets</TabsTrigger>
            <TabsTrigger value="quality">Quality</TabsTrigger>
          </TabsList>
          {tab !== 'budgets' && (
            <Segmented label="Period" options={periods} value={bucket} onChange={setBucket} />
          )}
        </div>
        <TabsContent value="usage">
          <UsageTab bucket={bucket} budgets={budgets} />
        </TabsContent>
        <TabsContent value="budgets">
          <BudgetsTab budgets={budgets} error={error} reload={load} />
        </TabsContent>
        <TabsContent value="quality">
          <QualityTab bucket={bucket} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
