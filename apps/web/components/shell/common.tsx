import { type ReactNode } from 'react';
import { Code2, Search, Sparkles, Terminal } from 'lucide-react';
import { cn } from '../ui/utils';
import { label } from './lib/format';

export { EmptyState as Empty } from '../ui/empty-state';

export function PanelHeading({
  title,
  count,
  right,
}: {
  title: string;
  count?: number;
  right?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        {count !== undefined && <span className="text-xs text-faint">{count}</span>}
      </div>
      {right}
    </div>
  );
}

// Ported from classic/manager.tsx; they reuse the classic CSS classes in globals.css.
export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={cn('badge', status)}>
      <span />
      {label(status)}
    </span>
  );
}

export function ProviderIcon({ name, small = false }: { name: string; small?: boolean }) {
  const size = small ? 14 : 20;
  return (
    <span className={cn('provider-icon', name, small && 'small')}>
      {name === 'codex' ? (
        <Code2 size={size} />
      ) : name === 'claude' ? (
        <Sparkles size={size} />
      ) : (
        <Terminal size={size} />
      )}
    </span>
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (s: string) => void;
  placeholder: string;
}) {
  return (
    <div className="filter-search">
      <Search size={16} />
      <input
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** Classic free-text filter: a row matches when its JSON contains the query. */
export const matching = <T,>(rows: T[], query: string) =>
  rows.filter((r) => JSON.stringify(r).toLowerCase().includes(query.toLowerCase()));

export function Policy({ name, value }: { name: string; value: string }) {
  return (
    <div className="policy">
      <span>{name}</span>
      <strong>{value}</strong>
    </div>
  );
}
