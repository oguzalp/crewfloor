'use client';
type Row = Record<string, any>;

/** #178: the bots whose review comments may send a pull request back from the merge step. */
export function ReviewBotsField({
  project: p,
  save,
}: {
  project: Row;
  save: (body: Row, message?: string) => unknown;
}) {
  const saved = ((p.reviewBots ?? []) as string[]).join(', ');
  return (
    <label className="field">
      Review bots that count (comma separated)
      <input
        key={saved}
        aria-label={`Review bots for ${p.name}`}
        placeholder="e.g. coderabbitai"
        defaultValue={saved}
        onBlur={(e) => {
          const names = e.target.value
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean);
          if (names.join(', ') !== saved) void save({ reviewBots: names }, 'Review bots saved');
        }}
      />
      <span className="text-xs text-muted-foreground">
        A merge step with a way back also sends the comments of these bots to the agent. People with
        write access always count.
      </span>
    </label>
  );
}
