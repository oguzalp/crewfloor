'use client';
import { formatDate } from '../../lib/format-date';
import { useCallback, useEffect, useState } from 'react';
import { Loader2, MessagesSquare } from 'lucide-react';
import { CeoPlanCard } from './ceo-plan-card';
import { ceoStatus, groupByDay, type CeoPlan } from './lib/ceo';
import { Empty } from './common';
import { useWorkspace } from './workspace';

/** The CEO tab: every plan by day, newest first, reloaded on each live event and after Send. */
export function CeoPanel() {
  const { request, setError, activity, snapshot, ceoPendingRun } = useWorkspace();
  const [plans, setPlans] = useState<CeoPlan[]>([]);
  const load = useCallback(
    () => request('/ceo/plans').then(setPlans, (e: Error) => setError(e.message)),
    [request, setError],
  );
  const latestEvent = activity[0]?.id;
  useEffect(() => {
    request('/ceo/plans').then(setPlans, (e: Error) => setError(e.message));
  }, [request, setError, latestEvent, ceoPendingRun]);

  const status = ceoStatus(ceoPendingRun, plans, snapshot.runs as Parameters<typeof ceoStatus>[2]);
  return (
    <div className="flex h-full flex-col overflow-y-auto">
      {status === 'thinking' && (
        <p role="status" className="flex items-center gap-2 px-3 py-2 text-sm text-muted">
          <Loader2 size={14} className="animate-spin" /> CEO is thinking…
        </p>
      )}
      {status === 'no-plan' && (
        <p role="status" className="px-3 py-2 text-sm text-muted">
          The CEO finished without a plan. Open its run in Runs to see why.
        </p>
      )}
      {plans.length ? (
        groupByDay(plans).map(({ day, plans: dayPlans }) => (
          <section key={day} aria-label={day} className="flex flex-col gap-3 p-3">
            <h3 className="text-xs text-faint">{formatDate(`${day}T00:00`)}</h3>
            {dayPlans.map((plan) => (
              <CeoPlanCard key={plan.id} plan={plan} onChange={load} />
            ))}
          </section>
        ))
      ) : (
        <Empty
          icon={MessagesSquare}
          title="No plans yet"
          description="Tell the CEO what you want in the bar below; its plans collect here."
        />
      )}
    </div>
  );
}
