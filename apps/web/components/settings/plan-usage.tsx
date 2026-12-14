'use client';
import { useWorkspace } from '../shell/workspace';

type Limit = {
  key: string;
  label: string;
  status: string | null;
  window: string | null;
  utilization: number | null;
  resetsAt: string | null;
  limitedUntil: string | null;
  updatedAt: string;
};
const windows: Record<string, string> = {
  five_hour: '5-hour window',
  seven_day: '7-day window',
  seven_day_opus: '7-day Opus window',
  seven_day_sonnet: '7-day Sonnet window',
  overage: 'extra usage',
};
/** A reset time as the user's clock shows it, with the day when it is not today. */
export function resetTime(value: string, now = Date.now()) {
  const at = new Date(value);
  const sameDay = at.toDateString() === new Date(now).toDateString();
  return at.toLocaleString(undefined, {
    ...(sameDay ? {} : { weekday: 'short' }),
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** #100: the plan usage each sign-in last reported, and whether work waits for a reset. */
export function PlanUsage() {
  const { snapshot, now } = useWorkspace();
  const limits = (snapshot.providerLimits ?? []) as Limit[];
  return (
    <div className="policy-list" aria-label="Plan usage">
      <h3 className="text-sm font-medium">Plan usage</h3>
      {limits.length ? (
        limits.map((l) => {
          const held = l.limitedUntil && Date.parse(l.limitedUntil) > now;
          return (
            <p key={l.key} className={held ? 'text-status-paused' : 'subtle'}>
              <b className="font-medium">{l.label}</b>
              {l.window && ` · ${windows[l.window] ?? l.window}`}
              {l.utilization !== null && ` · ${Math.round(l.utilization)}% used`}
              {held
                ? ` · limit reached, work waits until ${resetTime(l.limitedUntil!, now)}`
                : l.resetsAt && ` · resets ${resetTime(l.resetsAt, now)}`}
            </p>
          );
        })
      ) : (
        <p className="subtle">
          Shown once a run on a Claude subscription sign-in reports its usage. At the limit, work
          waits and resumes after the reset.
        </p>
      )}
    </div>
  );
}

/** Run page notice for a run held or stopped at the provider's usage limit. */
export function ProviderLimitAlert({
  run,
}: {
  run: { status?: string; reason?: string | null; limitedUntil?: string | null };
}) {
  if (run.reason !== 'provider_limit') return null;
  if (run.status === 'queued')
    return (
      <div className="alert">
        Waiting for the provider&apos;s usage limit to reset: it starts by itself after the reset
        (Settings → Runtimes shows when).
      </div>
    );
  if (run.status !== 'failed') return null;
  return (
    <div className="alert">
      Stopped at the provider&apos;s usage limit
      {run.limitedUntil ? `; it resets ${resetTime(run.limitedUntil)}` : ''}. A workflow step runs
      again by itself after the reset.
    </div>
  );
}
