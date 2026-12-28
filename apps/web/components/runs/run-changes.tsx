'use client';
import { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { parseDiff, REVIEW_NOTES_MAX, type DiffFile } from '@crewfloor/shared';
import { useAuthUser } from '../settings/use-auth-user';
import { ended } from '../shell/lib/format';
import { DiffFileView, type NoteActions } from './diff-file';
import { emptyDraft, readDraft, saveDraft } from './review-draft';
import { SendNotes } from './send-notes';

type Row = Record<string, any>;

/** Files open at first: in order while they stay small together, so a huge diff opens fast. */
const OPEN_LINES = 1500;
function openAtFirst(files: DiffFile[]) {
  let left = OPEN_LINES;
  return files.map((f) => {
    const lines = f.hunks.reduce((n, h) => n + h.lines.length, 0);
    left -= lines;
    return left >= 0;
  });
}

/** #177: what the run changed, per file, with notes that go to the agent in one go. */
export function RunChanges({
  run,
  events,
  newerRunId,
  focus,
  onFocused,
}: {
  run: Row;
  events: Row[];
  newerRunId: string | null;
  /** The file to open and scroll to, once. */
  focus: string | null;
  onFocused: () => void;
}) {
  const data = events.filter((e) => e.type === 'artifact').at(-1)?.data;
  const text: string | null = data ? data.text || 'No diff reported.' : null;
  const files = useMemo(() => (text ? parseDiff(text) : null), [text]);
  const user = useAuthUser();
  const canNote =
    ended(run.status) &&
    !newerRunId &&
    !!(run.sessionId || run.taskId) &&
    !!user &&
    user.role !== 'viewer';
  return (
    <>
      {!text && (
        <p className="no-results">
          {ended(run.status)
            ? 'This run reported no changes.'
            : 'Changed files show here when the run ends.'}
        </p>
      )}
      {text && !files && <pre className="diff-block">{text}</pre>}
      {files && newerRunId && (
        <p className="alert">
          The agent has worked on these files since.{' '}
          <Link href={`/runs/${newerRunId}`}>Review its newest run</Link>
        </p>
      )}
      {files && (
        <Review run={run} files={files} canNote={canNote} focus={focus} onFocused={onFocused} />
      )}
      {data?.truncated && (
        <p className="subtle text-sm">
          The changes are too large to show in full. Open the folder named under Details to see the
          rest.
        </p>
      )}
    </>
  );
}

function Review({
  run,
  files,
  canNote,
  focus,
  onFocused,
}: {
  run: Row;
  files: DiffFile[];
  canNote: boolean;
  focus: string | null;
  onFocused: () => void;
}) {
  const [open, setOpen] = useState(() => openAtFirst(files));
  const [draft, setDraft] = useState(() => readDraft(run.id));
  // Whether notes are possible is known a moment later; showing them then keeps the scroll.
  const notes = canNote ? draft.notes : [];
  const [unsaved, setUnsaved] = useState(false);
  const update = (next: typeof draft) => {
    setDraft(next);
    setUnsaved(!saveDraft(run.id, next));
  };
  const actions: NoteActions = canNote
    ? {
        add:
          notes.length < REVIEW_NOTES_MAX
            ? (note) =>
                update({ ...draft, notes: [...notes, { ...note, id: crypto.randomUUID() }] })
            : null,
        change: (id, note) =>
          update({ ...draft, notes: notes.map((n) => (n.id === id ? { ...n, note } : n)) }),
        remove: (id) => update({ ...draft, notes: notes.filter((n) => n.id !== id) }),
      }
    : null;
  const toggle = (i: number, value: boolean) =>
    setOpen((now) => files.map((_, n) => (n === i ? value : (now[n] ?? true))));
  const id = (i: number) => `diff-${run.id}-${i}`;
  const show = (i: number) => {
    // Opened first, so the scroll counts its lines.
    flushSync(() => toggle(i, true));
    void document.getElementById(id(i))?.scrollIntoView({ block: 'start' });
  };
  const target = focus === null ? -1 : files.findIndex((f) => f.path === focus);
  useEffect(() => {
    if (target < 0) return;
    const timer = setTimeout(() => {
      show(target);
      onFocused();
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per file asked for
  }, [target]);
  return (
    <section aria-label="Changes" className="diff-review">
      {files.length > 1 && (
        <ul className="diff-files" aria-label="Changed files">
          {files.map((f, i) => (
            <li key={i}>
              <button type="button" onClick={() => show(i)}>
                <code>{f.path}</code>
                <small className="diff-count-add">+{f.added}</small>
                <small className="diff-count-del">−{f.removed}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {canNote && !notes.length && (
        <p className="subtle text-sm">Select a line number to leave a note for the agent.</p>
      )}
      {files.map((f, i) => (
        <DiffFileView
          key={i}
          id={id(i)}
          file={f}
          open={open[i] ?? true}
          onToggle={(value) => toggle(i, value)}
          notes={notes.filter((n) => n.path === f.path)}
          actions={actions}
        />
      ))}
      {canNote && (
        <SendNotes
          runId={run.id}
          notes={notes}
          message={draft.message}
          unsaved={unsaved}
          onMessage={(message) => update({ ...draft, message })}
          onSent={() => update(emptyDraft)}
        />
      )}
    </section>
  );
}
