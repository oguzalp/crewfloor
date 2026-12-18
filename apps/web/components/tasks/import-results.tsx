'use client';
import type { TaskStatus } from '@crewfloor/shared';
import { statusLabels } from '../settings/tracker-wizard/draft';

export type FoundTask = { externalId: string; title: string; status: TaskStatus };

/** Search results to tick; an item already on the board cannot be ticked again. */
export function ImportResults({
  tasks,
  imported,
  ticked,
  onToggle,
}: {
  tasks: FoundTask[];
  imported: Set<string>;
  ticked: Set<string>;
  onToggle: (externalId: string) => void;
}) {
  return (
    <fieldset className="skill-choices import-results">
      <legend>Results</legend>
      {tasks.map((t) => (
        <label key={t.externalId}>
          <input
            type="checkbox"
            checked={imported.has(t.externalId) || ticked.has(t.externalId)}
            disabled={imported.has(t.externalId)}
            onChange={() => onToggle(t.externalId)}
          />
          {t.title}
          <small>{imported.has(t.externalId) ? 'Imported' : statusLabels[t.status]}</small>
        </label>
      ))}
      {!tasks.length && <p>Nothing found.</p>}
    </fieldset>
  );
}
