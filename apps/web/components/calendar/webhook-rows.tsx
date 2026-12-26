'use client';
import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '../ui/button';
import { Field } from '../shell/common';
import { fieldName, readExample, type WebhookDraft } from './webhook-model';

type Part = { draft: WebhookDraft; set: (patch: Partial<WebhookDraft>) => void };
const without = <T,>(rows: T[], index: number) => rows.filter((_, i) => i !== index);
const withRow = <T,>(rows: T[], index: number, patch: Partial<T>) =>
  rows.map((row, i) => (i === index ? { ...row, ...patch } : row));

function RemoveRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} className="icon-button" onClick={onClick}>
      <X size={14} />
    </button>
  );
}

/** The parts of a message the agent sees, by name and path. */
export function MessageFields({ draft: { fields }, set }: Part) {
  const [example, setExample] = useState('');
  const { paths, error } = readExample(example);
  const add = (path: string) => {
    const taken = fields.map((f) => f.name);
    set({ fields: [...fields, { name: path && fieldName(path, taken), path }] });
  };
  const full = fields.length >= 10;
  return (
    <div className="flex flex-col gap-2">
      <strong className="text-sm">Fields of the message for the prompt</strong>
      <small className="subtle">
        The agent sees only these, marked as text from outside. Without any, it only learns that a
        message arrived.
      </small>
      {fields.map((f, i) => (
        <div key={i} className="flex items-center gap-2">
          <input
            aria-label={`Name of field ${i + 1}`}
            placeholder="Title"
            required
            maxLength={60}
            className="min-w-0 flex-1"
            value={f.name}
            onChange={(e) => set({ fields: withRow(fields, i, { name: e.target.value }) })}
          />
          <input
            aria-label={`Path of field ${i + 1}`}
            placeholder="data.issue.title"
            required
            maxLength={200}
            className="min-w-0 flex-[2] font-mono"
            value={f.path}
            onChange={(e) => set({ fields: withRow(fields, i, { path: e.target.value }) })}
          />
          <RemoveRow
            label={`Remove field ${i + 1}`}
            onClick={() => set({ fields: without(fields, i) })}
          />
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" disabled={full} onClick={() => add('')}>
        <Plus size={14} /> Add field
      </Button>
      <details>
        <summary className="cursor-pointer text-sm">Pick from an example message</summary>
        <Field label="Example message (JSON)" hint="It stays in your browser and is not saved.">
          <textarea
            rows={4}
            className="font-mono"
            value={example}
            onChange={(e) => setExample(e.target.value)}
          />
        </Field>
        {error && <p className="error-text">{error}</p>}
        <div className="flex max-h-48 flex-col gap-1 overflow-auto">
          {paths.map((p) => (
            <button
              type="button"
              key={p.path}
              className="flex items-baseline gap-2 rounded px-2 py-1 text-left text-xs hover:bg-panel-2 disabled:opacity-50"
              disabled={full || fields.some((f) => f.path === p.path)}
              onClick={() => add(p.path)}
            >
              <code className="shrink-0">{p.path}</code>
              <span className="truncate text-muted">{p.value}</span>
            </button>
          ))}
        </div>
      </details>
    </div>
  );
}

/** What a message must say to start a run. */
export function Conditions({ draft: { conditions }, set }: Part) {
  return (
    <div className="flex flex-col gap-2">
      <strong className="text-sm">Start only when</strong>
      <small className="subtle">
        All must hold. Without conditions every message starts a run, a test message too. Separate
        values with commas.
      </small>
      {conditions.map((c, i) => (
        <div key={i} className="flex items-center gap-2">
          <input
            aria-label={`Field of condition ${i + 1}`}
            placeholder="action"
            required
            maxLength={200}
            className="min-w-0 flex-1 font-mono"
            value={c.path}
            onChange={(e) => set({ conditions: withRow(conditions, i, { path: e.target.value }) })}
          />
          <span className="text-sm text-muted">is</span>
          <input
            aria-label={`Values of condition ${i + 1}`}
            placeholder="opened, reopened"
            required
            className="min-w-0 flex-1"
            value={c.values}
            onChange={(e) =>
              set({ conditions: withRow(conditions, i, { values: e.target.value }) })
            }
          />
          <RemoveRow
            label={`Remove condition ${i + 1}`}
            onClick={() => set({ conditions: without(conditions, i) })}
          />
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={conditions.length >= 3}
        onClick={() => set({ conditions: [...conditions, { path: '', values: '' }] })}
      >
        <Plus size={14} /> Add condition
      </Button>
    </div>
  );
}
