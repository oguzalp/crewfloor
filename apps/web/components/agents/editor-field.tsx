import { type ReactNode } from 'react';
import { Field } from '../shell/common';
import type { AgentForm } from './agent-form';

export type SectionProps = {
  form: AgentForm;
  set: (patch: Partial<AgentForm>) => void;
  errors: Record<string, string>;
};

export function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="flex scroll-mt-4 flex-col gap-1 border-b border-line pb-5">
      <h3 className="mb-3 text-md font-medium">{title}</h3>
      {children}
    </section>
  );
}

export function EditorField({
  label,
  error,
  hint,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <Field label={label} hint={hint}>
      {children}
      {error && <small className="error-text">{error}</small>}
    </Field>
  );
}

/** Toggle chips for a set of values (skills, MCP servers). */
export function Chips({
  label,
  options,
  chosen,
  onToggle,
}: {
  label: string;
  options: { value: string; label: string }[];
  chosen: string[];
  onToggle: (value: string) => void;
}) {
  return (
    <div role="group" aria-label={label} className="mb-3 flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={chosen.includes(o.value)}
          onClick={() => onToggle(o.value)}
          className="rounded-pill border border-line px-3 py-1 text-sm aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-accent-ink"
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const toggled = (values: string[], value: string) =>
  values.includes(value) ? values.filter((x) => x !== value) : [...values, value];
