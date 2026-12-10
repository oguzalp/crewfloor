import { cn } from '../ui/utils';

/**
 * Crewfloor's mark (#189): a stack of office floors with three agents on the
 * top one. Drawn with theme tokens so it follows light and dark; the static
 * favicon (app/icon.svg) uses the dark theme's values.
 */
export function LogoMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden
      className={cn('shrink-0', className)}
    >
      <rect width="32" height="32" rx="8" fill="var(--accent)" />
      <path d="M16 6.5 27 12.6 16 18.7 5 12.6Z" fill="var(--accent-ink)" />
      <path
        d="M5 16.6 16 22.7 27 16.6M5 20.6 16 26.7 27 20.6"
        fill="none"
        stroke="var(--accent-ink)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity=".55"
      />
      <circle cx="11.4" cy="12.6" r="1.9" fill="var(--accent)" />
      <circle cx="16" cy="10.1" r="1.9" fill="var(--accent)" />
      <circle cx="20.6" cy="12.6" r="1.9" fill="var(--accent)" />
    </svg>
  );
}

/** Mark plus the product name, for the top bar and the login card. */
export function Logo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span className={cn('flex items-center gap-2', className)}>
      <LogoMark size={size} />
      <span className="text-md font-semibold tracking-tight text-text">Crewfloor</span>
    </span>
  );
}
