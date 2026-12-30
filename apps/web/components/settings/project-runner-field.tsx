'use client';
import { SelectField } from '../ui/select-field';
import { runnerChoices } from './runners';
import { useRunners } from './use-runners';

type Row = Record<string, any>;

/** Moves a project to another runner (#67); hidden while there is no other one to move it to. */
export function ProjectRunnerField({
  project: p,
  save,
}: {
  project: Row;
  save: (body: Row, message?: string) => unknown;
}) {
  const { runners, error } = useRunners();
  const choices = runnerChoices(runners ?? [], p.runnerId);
  if (error) return <p className="error-text">{error}</p>;
  if (choices.length < 2) return null;
  return (
    <label className="field">
      Runner
      <SelectField
        aria-label={`Runner for ${p.name}`}
        value={p.runnerId}
        onChange={(e) => void save({ runnerId: e.target.value }, 'Project moved to the runner')}
      >
        {choices.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
            {r.revokedAt ? ' (revoked)' : ''}
          </option>
        ))}
      </SelectField>
      <span className="text-xs text-muted-foreground">
        The machine that works in this folder. The same path must exist there; files are not copied.
        A project with active runs cannot be moved.
      </span>
    </label>
  );
}
