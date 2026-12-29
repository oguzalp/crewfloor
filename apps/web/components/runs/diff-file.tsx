'use client';
import { Fragment, memo, useCallback, useState } from 'react';
import { MessageSquarePlus } from 'lucide-react';
import { noteLines, type DiffFile, type DiffLine } from '@crewfloor/shared';
import { tokensFor, type Token } from '../../lib/diff-tokens';
import { Button } from '../ui/button';
import { NoteCard, NoteEditor } from './diff-note';
import { useFileTokens } from './use-file-tokens';
import { anchorOf, type DraftNote, type Selection } from './review-draft';

const MARK = { add: '+', del: '−', ctx: ' ' };

/** What a note can do; null when this run's diff cannot take notes. */
export type NoteActions = {
  /** Null when no more notes fit in one review. */
  add: ((note: Omit<DraftNote, 'id'>) => void) | null;
  change: (id: string, note: string) => void;
  remove: (id: string) => void;
} | null;

/** Memoized: a file can have thousands of lines, and a selection changes only a few. */
const Line = memo(function Line({
  line,
  tokens,
  hunk,
  index,
  selected,
  onPick,
}: {
  line: DiffLine;
  /** Its coloured pieces; none while they load or when the file stays plain. */
  tokens?: Token[];
  hunk: number;
  index: number;
  selected: boolean;
  onPick?: (hunk: number, line: number, extend: boolean) => void;
}) {
  const label = line.new === null ? `removed line ${line.old}` : `line ${line.new}`;
  return (
    <div className={`diff-line diff-${line.kind}${selected ? ' diff-selected' : ''}`}>
      {onPick ? (
        <button
          type="button"
          className="diff-gutter"
          aria-label={`Add a note on ${label}`}
          onClick={(e) => onPick(hunk, index, e.shiftKey)}
        >
          <span>{line.old}</span>
          <span>{line.new}</span>
        </button>
      ) : (
        <span className="diff-gutter">
          <span>{line.old}</span>
          <span>{line.new}</span>
        </span>
      )}
      <span aria-hidden="true">{MARK[line.kind]}</span>
      <code>
        {tokensFor(tokens, line.text)?.map((t, i) => (
          <span key={i} style={{ color: t.color }}>
            {t.text}
          </span>
        )) ?? line.text}
      </code>
    </div>
  );
});

/** #177: one file of a run's diff. Its lines are drawn only while it is open. */
export function DiffFileView({
  id,
  file,
  open,
  onToggle,
  notes,
  actions,
}: {
  id: string;
  file: DiffFile;
  open: boolean;
  onToggle: (open: boolean) => void;
  notes: DraftNote[];
  actions: NoteActions;
}) {
  // undefined = no note is being written; null = a note on the whole file.
  const [at, setAt] = useState<Selection | undefined>();
  const tokens = useFileTokens(file, open);
  const pick = useCallback(
    (hunk: number, line: number, extend: boolean) =>
      setAt((now) =>
        extend && now && now.hunk === hunk
          ? { hunk, from: Math.min(now.from, line), to: Math.max(now.to, line) }
          : { hunk, from: line, to: line },
      ),
    [],
  );
  const editor = () => {
    const anchor = anchorOf(file, at!);
    const lines = noteLines(anchor);
    return (
      <NoteEditor
        label={lines ? `Note on ${lines}` : 'Note on the whole file'}
        hint={at ? 'Shift-click another line number to cover several lines.' : undefined}
        onCancel={() => setAt(undefined)}
        onSave={(note) => {
          actions?.add?.({ ...anchor, note, hunk: at?.hunk ?? null, line: at?.to ?? null });
          setAt(undefined);
        }}
      />
    );
  };
  const cards = (hunk: number | null, line: number | null) =>
    notes
      .filter((n) => n.hunk === hunk && n.line === line)
      .map((n) => (
        <NoteCard
          key={n.id}
          note={n}
          onChange={(text) => actions?.change(n.id, text)}
          onRemove={() => actions?.remove(n.id)}
        />
      ));
  return (
    <section className="diff-file" id={id} aria-label={file.path}>
      <header>
        <button
          type="button"
          className="diff-file-name"
          aria-expanded={open}
          onClick={() => onToggle(!open)}
        >
          <span aria-hidden="true">{open ? '▾' : '▸'}</span>
          <code>{file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}</code>
        </button>
        {file.status !== 'modified' && <small>{file.status}</small>}
        <small className="diff-count-add">+{file.added}</small>
        <small className="diff-count-del">−{file.removed}</small>
        {!open && notes.length > 0 && (
          <small>{notes.length === 1 ? '1 note' : `${notes.length} notes`}</small>
        )}
        {actions?.add && (
          <Button
            size="icon"
            variant="ghost"
            aria-label={`Add a note on ${file.path}`}
            onClick={() => {
              setAt(null);
              onToggle(true);
            }}
          >
            <MessageSquarePlus size={14} />
          </Button>
        )}
      </header>
      {open && (
        <div className="diff-body">
          {cards(null, null)}
          {at === null && editor()}
          {!file.hunks.length && (
            <p className="subtle text-sm">
              {file.binary ? 'Binary file.' : 'No lines to show for this file.'}
            </p>
          )}
          {file.hunks.map((hunk, h) => (
            <Fragment key={h}>
              {hunk.header && <div className="diff-hunk">{hunk.header}</div>}
              {hunk.lines.map((line, l) => (
                <Fragment key={l}>
                  <Line
                    line={line}
                    tokens={tokens?.[h]?.[l]}
                    selected={!!at && at.hunk === h && at.from <= l && l <= at.to}
                    hunk={h}
                    index={l}
                    onPick={actions?.add ? pick : undefined}
                  />
                  {cards(h, l)}
                  {at && at.hunk === h && at.to === l && editor()}
                </Fragment>
              ))}
            </Fragment>
          ))}
        </div>
      )}
    </section>
  );
}
