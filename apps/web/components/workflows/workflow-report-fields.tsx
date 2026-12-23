'use client';
import {
  DEFAULT_OUTCOME_WORDS,
  outcomeSchema,
  reviewNames,
  type OutcomeWords,
  type ReviewName,
  type Transition,
} from '@crewfloor/shared';
import { EditorField } from '../agents/editor-field';

const listLabels: Record<ReviewName, string> = {
  warnings: 'warnings',
  assumptions: 'assumptions',
  questions: 'open questions',
  deliverables: 'deliverables, until I approve them',
};
const splitWords = (v: string) =>
  v
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * When a successful step waits for a person (#106). A step that only completes has no report, so it
 * can wait on its deliverables alone (#159).
 */
export function ReviewFields({
  transition: t,
  set,
}: {
  transition: Transition;
  set: (patch: Partial<Transition>) => void;
}) {
  const review = t.review_if ?? [];
  const names = t.on_outcome ? reviewNames : (['deliverables'] as const);
  return (
    <fieldset className="flex flex-wrap items-center gap-3 text-sm">
      <legend className="mb-1 text-xs text-muted">
        Ask me before going on when the step reports
      </legend>
      {names.map((name) => (
        <label key={name} className="flex items-center gap-1.5">
          <input
            type="checkbox"
            className="size-3.5 accent-accent"
            checked={review.includes(name)}
            onChange={(e) => {
              const next = e.target.checked ? [...review, name] : review.filter((x) => x !== name);
              set({ review_if: next.length ? next : undefined });
            }}
          />
          {listLabels[name]}
        </label>
      ))}
    </fieldset>
  );
}

/** #106: the words a status line may use. */
export function ReportFields({
  transition: t,
  set,
}: {
  transition: Transition;
  set: (patch: Partial<Transition>) => void;
}) {
  const words = t.on_outcome?.words ?? {};
  const setWords = (patch: Partial<OutcomeWords>) => {
    const next = Object.fromEntries(
      Object.entries({ ...words, ...patch }).filter(([, v]) => (Array.isArray(v) ? v.length : v)),
    ) as OutcomeWords;
    set({
      on_outcome: { ...t.on_outcome!, words: Object.keys(next).length ? next : undefined },
    });
  };
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-xs text-muted">
        Status words (for agents that reply with a line instead of the handoff tool)
      </summary>
      <div className="mt-2 grid grid-cols-4 gap-3">
        <EditorField label="Line starts with">
          <input
            value={words.marker ?? ''}
            placeholder={DEFAULT_OUTCOME_WORDS.marker}
            maxLength={30}
            onChange={(e) => setWords({ marker: e.target.value || undefined })}
          />
        </EditorField>
        {outcomeSchema.options.map((status) => (
          <EditorField key={status} label={`Words for ${status}`}>
            <input
              defaultValue={(words[status] ?? []).join(', ')}
              placeholder={DEFAULT_OUTCOME_WORDS[status].join(', ')}
              onBlur={(e) => setWords({ [status]: splitWords(e.target.value) })}
            />
          </EditorField>
        ))}
      </div>
    </details>
  );
}
