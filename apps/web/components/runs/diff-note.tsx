'use client';
import { useState } from 'react';
import { noteLines } from '@crewfloor/shared';
import { Button } from '../ui/button';
import type { DraftNote } from './review-draft';

/** Writes one note; ⌘/Ctrl+Enter saves it, Escape closes it. */
export function NoteEditor({
  label,
  hint,
  initial = '',
  onSave,
  onCancel,
}: {
  label: string;
  hint?: string;
  initial?: string;
  onSave: (note: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initial);
  const save = () => text.trim() && onSave(text.trim());
  return (
    <div className="diff-note">
      <label className="field">
        {label}
        <textarea
          rows={3}
          maxLength={5000}
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onCancel();
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
          }}
        />
      </label>
      {hint && <p className="subtle text-xs">{hint}</p>}
      <div className="diff-note-actions">
        <Button size="sm" disabled={!text.trim()} onClick={save}>
          Save note
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** A saved, unsent note, with Edit and Remove. */
export function NoteCard({
  note: n,
  onChange,
  onRemove,
}: {
  note: DraftNote;
  onChange: (note: string) => void;
  onRemove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const lines = noteLines(n);
  const place = lines ? `Note on ${lines}` : 'Note on the whole file';
  if (editing)
    return (
      <NoteEditor
        label={place}
        initial={n.note}
        onCancel={() => setEditing(false)}
        onSave={(note) => {
          onChange(note);
          setEditing(false);
        }}
      />
    );
  return (
    <div className="diff-note" role="group" aria-label={place}>
      <small>{place}</small>
      <p>{n.note}</p>
      <div className="diff-note-actions">
        <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
          Edit
        </Button>
        <Button size="sm" variant="ghost" onClick={onRemove}>
          Remove
        </Button>
      </div>
    </div>
  );
}
