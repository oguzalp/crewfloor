import { GitBranch } from 'lucide-react';
import { RunUsageTable } from './run-usage-table';
import { TechnicalLog } from './technical-log';
import type { RunDetails } from './use-run';

/** The Details tab: where the run worked, what it used and its raw log. */
export function RunInfo({ details: { run, usage, events } }: { details: RunDetails }) {
  return (
    <section aria-label="Details" className="flex flex-col gap-3">
      {run.worktree && (
        <div className="worktree-path">
          <GitBranch size={14} className="shrink-0" />
          <code>{run.worktree}</code>
        </div>
      )}
      <h3 className="text-sm font-semibold">Usage</h3>
      <RunUsageTable usage={usage} />
      <TechnicalLog events={events} />
    </section>
  );
}
