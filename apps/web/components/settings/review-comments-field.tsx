'use client';
type Row = Record<string, any>;

/** #276: whether Crewfloor posts review results on the project's pull requests. */
export function ReviewCommentsField({
  project: p,
  save,
}: {
  project: Row;
  save: (body: Row, message?: string) => unknown;
}) {
  return (
    <div className="field">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-3.5 accent-accent"
          aria-label={`Post review results for ${p.name}`}
          checked={!!p.reviewComments}
          onChange={(e) =>
            void save({ reviewComments: e.target.checked }, 'Review comments setting saved')
          }
        />
        Post review results on the pull request
      </label>
      <span className="text-xs text-muted-foreground">
        Crewfloor adds one comment for each finished review, on GitHub, GitLab and Bitbucket. Turn
        it off if your agents already comment themselves.
      </span>
    </div>
  );
}
