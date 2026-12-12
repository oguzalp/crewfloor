type Row = Record<string, any>;

/** #66: how long the merge gate retries while the pull request's checks still run. */
export function ChecksWaitField({
  project: p,
  save,
}: {
  project: Row;
  save: (body: Row, message?: string) => unknown;
}) {
  return (
    <label className="field">
      Wait for running checks (minutes)
      <input
        key={p.checksTimeoutMinutes ?? 60}
        type="number"
        min={0}
        max={1440}
        aria-label={`Wait for running checks for ${p.name}`}
        defaultValue={p.checksTimeoutMinutes ?? 60}
        onBlur={(e) => {
          const minutes = Number(e.target.value);
          if (
            Number.isInteger(minutes) &&
            minutes >= 0 &&
            minutes <= 1440 &&
            minutes !== p.checksTimeoutMinutes
          )
            void save({ checksTimeoutMinutes: minutes }, 'Check wait saved');
        }}
      />
      <span className="text-xs text-muted-foreground">
        While checks still run, the merge tries again every minute for this long, then asks you. A
        red check asks at once. 0 asks at once while checks run.
      </span>
    </label>
  );
}
