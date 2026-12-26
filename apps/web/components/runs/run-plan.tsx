type Row = Record<string, any>;

/** #188: what a run that only plans is doing, or that it ended without a plan. */
export function RunPlan({ run, hasPlan }: { run: Row; hasPlan: boolean }) {
  if (!run.input?.planFirst) return null;
  if (['queued', 'dispatching', 'running', 'waiting_approval'].includes(run.status))
    return <div className="alert">Plan first: the agent writes a plan and changes no files.</div>;
  if (run.status !== 'completed' || hasPlan) return null;
  return (
    <div className="alert error">
      This run ended without a new plan, so there is nothing new to approve. Continue the session
      below to ask for one.
    </div>
  );
}
