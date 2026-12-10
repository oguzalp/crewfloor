import { cn } from './utils';

/** Placeholder block while data loads; with a label it announces itself as a status. */
export function Skeleton({ label, className }: { label?: string; className?: string }) {
  return (
    <div
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(
        'h-4 animate-pulse rounded-md bg-panel-2 motion-reduce:animate-none',
        className,
      )}
    />
  );
}
