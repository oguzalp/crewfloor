'use client';

type Row = Record<string, any>;

/** Where a project's runs work: a worktree each (#158), cut from freshly fetched code (#7). */
export function WorktreeFields({
  project: p,
  save,
}: {
  project: Row;
  save: (body: Row, message?: string) => unknown;
}) {
  return (
    <>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-3.5 accent-accent"
          aria-label={`Separate worktree per run for ${p.name}`}
          checked={!p.runInPlace}
          onChange={(e) => void save({ runInPlace: !e.target.checked }, 'Run setting saved')}
        />
        Separate worktree per run
      </label>
      <span className="text-xs text-muted-foreground">
        On: each run of a Git project works on its own branch, which a pull request or you merge.
        Off: runs work in the project folder, one at a time. A folder without Git always works in
        place.
      </span>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-3.5 accent-accent"
          aria-label={`Fetch before each run for ${p.name}`}
          disabled={p.runInPlace}
          checked={p.fetchBase && !p.runInPlace}
          onChange={(e) => void save({ fetchBase: e.target.checked }, 'Run setting saved')}
        />
        Fetch before each run
      </label>
      <span className="text-xs text-muted-foreground">
        Each new worktree starts from the latest code on the Git server (origin), read with the code
        host connection above or the runner host&apos;s Git sign-in. The project folder&apos;s own
        files stay as they are. Needs a worktree per run.
      </span>
    </>
  );
}
