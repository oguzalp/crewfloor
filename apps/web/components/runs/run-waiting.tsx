import Link from 'next/link';

/** Why a queued run has not started yet, or that a budget stopped it; provider limits have their own notice. */
export function RunWaiting({
  run,
}: {
  run: { status?: string; reason?: string | null; waitingFor?: string | null };
}) {
  if (run.reason === 'budget')
    return (
      <div className={run.status === 'queued' ? 'alert' : 'alert error'}>
        {run.status === 'queued' ? (
          <>
            Waiting on a budget. Allow it in Approvals or raise the limit on{' '}
            <Link href="/budget?tab=budgets">Budget</Link>.
          </>
        ) : (
          'Stopped: budget cap reached'
        )}
      </div>
    );
  if (run.status !== 'queued') return null;
  if (run.reason === 'runner_offline')
    return (
      <div className="alert">
        Waiting for the host runner. Start it with <code>crewfloor start</code> (in a clone:{' '}
        <code>pnpm start:local</code>).
      </div>
    );
  if (run.reason === 'extension') return <div className="alert">Waiting: {run.waitingFor}</div>;
  if (run.reason === 'slots_full')
    return (
      <div className="alert">
        Waiting for a free slot: the parallel run limit in Settings is reached.
      </div>
    );
  if (run.reason === 'agent_busy')
    return (
      <div className="alert">Waiting for its agent: the agent is at its parallel run limit.</div>
    );
  if (run.reason === 'folder_busy')
    return (
      <div className="alert">
        Waiting for the project folder: another run is working in it. This run starts by itself
        after it. A Git project can turn on Separate worktree per run in Settings → Projects to run
        them side by side.
      </div>
    );
  return null;
}
