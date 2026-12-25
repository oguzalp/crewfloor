'use client';
import { quietRuns } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Policy } from '../shell/common';
import { useWorkspace } from '../shell/workspace';

/** Policies for running work: how many runs at once, and when a quiet one is reported (#189). */
export function RunPolicies() {
  const { snapshot, act, request } = useWorkspace();
  const maxRuns = snapshot.settings.concurrency?.maxRuns || 2;
  const quiet = quietRuns(snapshot.settings.quietRuns).minutes;
  return (
    <>
      <Policy name="Parallel runs" value={`${maxRuns} at once, across all agents`} />
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          const value = Number(new FormData(e.currentTarget).get('maxRuns'));
          void act(
            () => request('/settings/concurrency', { maxRuns: value }, 'PUT'),
            'Parallel runs updated',
          );
        }}
      >
        <input
          aria-label="Parallel runs"
          name="maxRuns"
          type="number"
          min="1"
          max="16"
          defaultValue={maxRuns}
        />
        <Button variant="outline" size="sm">
          Save parallel runs
        </Button>
      </form>
      <Policy
        name="Warn about quiet runs after"
        value={quiet === null ? 'Off' : `${quiet} minutes without activity; the run goes on`}
      />
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          const minutes = Number(new FormData(e.currentTarget).get('quietMinutes'));
          void act(
            () => request('/settings/quiet-runs', { minutes }, 'PUT'),
            'Quiet run warning updated',
          );
        }}
      >
        <input
          aria-label="Minutes before a quiet run is reported"
          name="quietMinutes"
          type="number"
          min="5"
          max="240"
          required
          defaultValue={quiet ?? 20}
        />
        <Button variant="outline" size="sm">
          {quiet === null ? 'Turn on' : 'Save minutes'}
        </Button>
        {quiet !== null && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              void act(
                () => request('/settings/quiet-runs', { minutes: null }, 'PUT'),
                'Quiet run warning turned off',
              )
            }
          >
            Turn off
          </Button>
        )}
      </form>
    </>
  );
}
