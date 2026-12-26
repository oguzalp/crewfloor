import { runNotesSchema } from '@crewfloor/shared';

type Row = Record<string, any>;

/** #191: the notes the agent started this run with, as they were then. */
export function RunNotes({ run }: { run: Row }) {
  const notes = runNotesSchema.parse(run.input?.notes);
  if (!notes.length) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted">
        Started with {notes.length === 1 ? '1 note' : `${notes.length} notes`}
      </summary>
      <ol className="my-2 list-decimal pl-6">
        {notes.map((n) => (
          <li key={n.id} className="break-words">
            {n.text}
          </li>
        ))}
      </ol>
    </details>
  );
}
