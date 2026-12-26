'use client';
import { useCallback, useEffect, useState } from 'react';
import type { BudgetPolicy } from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';
import { Button } from '../ui/button';

/** The editable default per-run cap, with the fixed warn and stop rule beside it. */
export function PerRunCap() {
  const { request, act } = useWorkspace();
  const [policy, setPolicy] = useState<BudgetPolicy | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(
    () =>
      request('/budgets/policy').then(
        (p: BudgetPolicy) => {
          setPolicy(p);
          setError('');
        },
        (e: Error) => setError(e.message),
      ),
    [request],
  );
  useEffect(() => void load(), [load]);
  return (
    <section className="panel flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div>
        <label htmlFor="default-run-cap" className="text-sm font-medium">
          Default per-run cap (USD)
        </label>
        <p className="text-xs text-muted">
          What a run reserves when its agent sets no cap. A budget warns at its threshold (default
          80 %), stops at 100 % and asks in Approvals.
        </p>
      </div>
      {error && <p className="error-text">{error}</p>}
      {policy && (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const defaultRunCapUsd = Number(new FormData(e.currentTarget).get('cap'));
            void act(async () => {
              await request('/budgets/policy', { defaultRunCapUsd }, 'PUT');
              await load();
            }, 'Per-run cap saved');
          }}
        >
          <div className="w-24">
            <input
              id="default-run-cap"
              name="cap"
              type="number"
              required
              min="0.01"
              step="0.01"
              // Remount on a new value so a reload shows what was saved.
              key={policy.defaultRunCapUsd}
              defaultValue={policy.defaultRunCapUsd}
            />
          </div>
          <Button variant="outline" size="sm">
            Save cap
          </Button>
        </form>
      )}
    </section>
  );
}
