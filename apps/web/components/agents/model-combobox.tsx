'use client';
import { useRef, useState } from 'react';
import { Command } from 'cmdk';
import { Check, ChevronDown, RefreshCw, TriangleAlert } from 'lucide-react';
import type { Runtime } from '@crewfloor/shared';
import { catalogNote, groupModels, missingFromList } from './model-options';
import { ModelOption } from './model-option';
import { useModelCatalog } from './use-model-catalog';

/**
 * A searchable model picker: My models first, the provider's other models once something is typed,
 * and the runtime default as `emptyLabel`. An id that nothing matches can still be used as typed. A saved id the provider no longer lists
 * stays selected, with a warning.
 */
export function ModelCombobox({
  label,
  runtime,
  connectionId,
  value,
  onChange,
  emptyLabel,
  className = 'select-trigger',
}: {
  label: string;
  runtime: Runtime;
  connectionId: string | null;
  value: string;
  onChange: (model: string) => void;
  /** The entry for `''`; omitted when an id is required (OpenRouter). */
  emptyLabel?: string;
  className?: string;
}) {
  const { view, error, refresh, addToMine } = useModelCatalog(runtime, connectionId);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const models = view?.models ?? [];
  const { mine, rest, hidden } = groupModels(view, search);
  const typed = search.trim();
  const close = () => {
    setOpen(false);
    setSearch('');
    trigger.current?.focus();
  };
  const pick = (model: string) => {
    close();
    onChange(model);
    if (model) void addToMine(model, models.find((m) => m.id === model)?.name ?? null);
  };
  const current = models.find((m) => m.id === value);
  return (
    <div
      className="combobox model-combobox"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="listbox"
        className={className}
        onClick={() => setOpen(!open)}
      >
        <span>{value ? (current?.name ?? value) : (emptyLabel ?? 'Choose a model')}</span>
        <ChevronDown size={14} />
      </button>
      {missingFromList(value, view) && (
        <small className="model-warning">
          <TriangleAlert size={12} /> Not in the provider&apos;s current list
        </small>
      )}
      {open && (
        <Command
          className="combobox-content model-combobox-content"
          label={label}
          shouldFilter={false}
          // Inside a field <label>, a click on an entry would also "click" the trigger and reopen it.
          onClick={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
          }}
        >
          <Command.Input
            autoFocus
            placeholder="Search all models…"
            value={search}
            onValueChange={setSearch}
          />
          <Command.List>
            {emptyLabel && !typed && (
              <Command.Item value="__default" onSelect={() => pick('')}>
                <span>{emptyLabel}</span>
                {value === '' && <Check size={14} />}
              </Command.Item>
            )}
            {(
              [
                ['My models', mine],
                ['All models', rest],
              ] as const
            ).map(
              ([heading, list]) =>
                !!list.length && (
                  <Command.Group key={heading} heading={heading}>
                    {list.map((m) => (
                      <Command.Item key={m.id} value={m.id} onSelect={() => pick(m.id)}>
                        <ModelOption model={m} />
                        {m.id === value && <Check size={14} />}
                      </Command.Item>
                    ))}
                  </Command.Group>
                ),
            )}
            {!!hidden && <p className="model-search-hint">Type to search {hidden} more models.</p>}
            {typed && !/\s/.test(typed) && !mine.length && !rest.length && (
              <Command.Item value={`__custom:${typed}`} onSelect={() => pick(typed)}>
                <span>
                  Use <code>{typed}</code>
                </span>
              </Command.Item>
            )}
            {!mine.length && !rest.length && (!typed || /\s/.test(typed)) && (
              <p className="model-search-hint">No models.</p>
            )}
          </Command.List>
          <div className="model-combobox-footer">
            <small>{error ?? catalogNote(view)}</small>
            {view?.refreshable && (
              <button
                type="button"
                className="icon-button"
                aria-label="Refresh models"
                title="Refresh models"
                disabled={view.refreshing}
                onClick={() => void refresh()}
              >
                <RefreshCw size={12} className={view.refreshing ? 'animate-spin' : undefined} />
              </button>
            )}
          </div>
        </Command>
      )}
    </div>
  );
}
