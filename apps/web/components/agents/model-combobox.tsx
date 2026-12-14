'use client';
import { useEffect, useRef, useState } from 'react';
import { Command } from 'cmdk';
import { Check, ChevronDown, RefreshCw, TriangleAlert } from 'lucide-react';
import type { ModelCatalogView, Runtime } from '@crewfloor/shared';
import { request } from '../../lib/api';
import { catalogNote, matchModel, missingFromList, modelMeta } from './model-options';

const POLL_MS = 3000;
const MAX_POLLS = 20;

/**
 * The model list for a runtime and connection (#103): the provider's cached list, else the built-in
 * one. Polls while the runner loads it; `refresh` asks for a new list.
 */
export function useModelCatalog(runtime: Runtime, connectionId: string | null) {
  // Tagged with its query, so a list for the previous runtime or connection is never shown.
  const [loaded, setLoaded] = useState<{ query: string; view: ModelCatalogView } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const polls = useRef(0);
  const query = `/model-catalog?runtime=${runtime}${connectionId ? `&connectionId=${connectionId}` : ''}`;
  // `tick` reloads while the runner loads the list; each load is dropped once the query changes.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    request(query).then(
      (view: ModelCatalogView) => alive && (setLoaded({ query, view }), setError(null)),
      (e: Error) => alive && setError(e.message || 'Could not load models'),
    );
    return () => {
      alive = false;
    };
  }, [query, tick]);
  useEffect(() => {
    polls.current = 0;
  }, [query]);
  const view = loaded?.query === query ? loaded.view : null;
  useEffect(() => {
    if (!view?.refreshing || polls.current >= MAX_POLLS) return;
    const timer = setTimeout(() => {
      polls.current += 1;
      setTick((t) => t + 1);
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [view]);
  const refresh = async () => {
    try {
      polls.current = 0;
      setLoaded({
        query,
        view: await request('/model-catalog/refresh', { runtime, connectionId }),
      });
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? 'Could not refresh models');
    }
  };
  return { view, error, refresh };
}

/**
 * A searchable model picker: provider models with context and price, the runtime default as
 * `emptyLabel`, and any typed id (custom or not listed yet). A saved id the provider no longer lists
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
  const { view, error, refresh } = useModelCatalog(runtime, connectionId);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const models = view?.models ?? [];
  const shown = models.filter((m) => matchModel(m, search)).slice(0, 200);
  const typed = search.trim();
  const close = () => {
    setOpen(false);
    setSearch('');
    trigger.current?.focus();
  };
  const pick = (model: string) => {
    close();
    onChange(model);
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
            placeholder="Search models or type an id…"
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
            {shown.map((m) => {
              const meta = modelMeta(m);
              return (
                <Command.Item key={m.id} value={m.id} onSelect={() => pick(m.id)}>
                  <span className="model-option">
                    <span className="model-option-name">{m.name ?? m.id}</span>
                    {m.name && <code>{m.id}</code>}
                    {meta && <small>{meta}</small>}
                  </span>
                  {m.id === value && <Check size={14} />}
                </Command.Item>
              );
            })}
            {typed && !/\s/.test(typed) && !models.some((m) => m.id === typed) && (
              <Command.Item value={`__custom:${typed}`} onSelect={() => pick(typed)}>
                <span>
                  Use <code>{typed}</code>
                </span>
              </Command.Item>
            )}
            {!shown.length && !typed && <Command.Empty>No models.</Command.Empty>}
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
