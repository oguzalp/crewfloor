import { formatTime } from '../../lib/format-date';
import { quietFor } from '@crewfloor/shared';
import { isQuiet, lastActivity } from './quiet';

type Row = Record<string, any>;

/** #189: says a running run went quiet and what it did last; stopping it is up to the reader. */
export function RunQuiet({ run, events }: { run: Row; events: Row[] }) {
  if (!isQuiet(run)) return null;
  const last = lastActivity(events);
  return (
    <div className="alert" role="status">
      <span>
        <strong>No activity for {quietFor(run.quietSince)}.</strong>{' '}
        {last && (
          <>
            Last, {last.text} at {formatTime(last.at)}.{' '}
          </>
        )}
        A long command looks the same as a hang. The run goes on until you select Cancel run.
      </span>
    </div>
  );
}
