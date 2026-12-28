'use client';
import { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { parseDiff, REVIEW_NOTES_MAX, type DiffFile } from '@crewfloor/shared';
import { useAuthUser } from '../settings/use-auth-user';
import { ended, relative } from '../shell/lib/format';
import { DiffFileView, type NoteActions } from './diff-file';
import { emptyDraft, readDraft, saveDraft } from './review-draft';
import { SendNotes } from './send-notes';

type Row = Record<string, any>;

/** Files open at first: in order while they stay small together, so a huge diff opens fast. */
const OPEN_LINES = 1500;
function openAtFirst(files: DiffFile[]) {
  let left = OPEN_LINES;
  return new Map(
    files.map((f) => {
      left -= f.hunks.reduce((n, h) => n + h.lines.length, 0);
      return [f.path, left >= 0];
    }),
  );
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
  const last = events.filter((e) => e.type === 'artifact').at(-1);
  const data = last?.data;
  const working = !ended(run.status);
  const diff: string = data?.text ?? '';
  const files = useMemo(() => (diff ? parseDiff(diff) : null), [diff]);
  // While the agent works an empty diff means that it took its changes back.
  const text = diff || (data && !working ? 'No diff reported.' : null);
  const user = useAuthUser();
  const canNote =
    !working && !newerRunId && !!(run.sessionId || run.taskId) && !!user && user.role !== 'viewer';
  return (
    <>
      {!text && (
        <p className="no-results">
          {working
            ? 'No changed files yet. They show here while the agent works.'
            : 'This run reported no changes.'}
        </p>
      )}
      {text && working && <Updated at={last?.at} />}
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

/** How fresh the changes of a working run are (#225). */
function Updated({ at }: { at: string }) {
  return (
    <p className="subtle text-sm">
      The agent is still working. Updated {relative(at).toLowerCase()}.
    </p>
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
  // By path: files join and leave the list while the agent works (#225).
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const first = useMemo(() => openAtFirst(files), [files]);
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
    setToggled((now) => ({ ...now, [files[i].path]: value }));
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
            <li key={f.path}>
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
          key={f.path}
          id={id(i)}
          file={f}
          open={toggled[f.path] ?? first.get(f.path) ?? true}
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
