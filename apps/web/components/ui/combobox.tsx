'use client';
import { useEffect, useRef, useState } from 'react';
import { Command } from 'cmdk';
import { Check, ChevronDown } from 'lucide-react';

export type ComboboxOption = { value: string; label: string };

// Match on the label only: values are ids, and cmdk's default fuzzy filter would match their characters.
const byLabel = (_value: string, search: string, keywords?: string[]) =>
  keywords?.[0]?.toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0;

/** A select with a search box (cmdk): type to filter, arrows to move, Enter to pick, Escape to close. */
export function Combobox({
  label,
  value,
  options,
  onChange,
  searchPlaceholder = 'Search…',
}: {
  label: string;
  value: string;
  options: ComboboxOption[];
  onChange: (value: string) => void;
  searchPlaceholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Opens on the current value, scrolled into view, so a long list never hides the selection.
  useEffect(() => {
    if (open)
      list.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [open]);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <div
      className="combobox"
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
        className="select-trigger"
        onClick={() => setOpen(!open)}
      >
        <span>{options.find((o) => o.value === value)?.label ?? ''}</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <Command
          className="combobox-content"
          label={label}
          defaultValue={value}
          filter={byLabel}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
          }}
        >
          <Command.Input autoFocus placeholder={searchPlaceholder} />
          <Command.List ref={list}>
            <Command.Empty>No matches.</Command.Empty>
            {options.map((o) => (
              <Command.Item
                key={o.value}
                value={o.value}
                keywords={[o.label]}
                onSelect={() => {
                  close();
                  onChange(o.value);
                }}
              >
                <span>{o.label}</span>
                {o.value === value && <Check size={14} />}
              </Command.Item>
            ))}
          </Command.List>
        </Command>
      )}
    </div>
  );
}
