'use client';
import { cn } from './utils';

/**
 * On/off control (#189): a token-styled `role="switch"` button. Use it for a
 * setting that applies at once; use a checkbox inside forms that are saved.
 */
export function Switch({
  checked,
  onChange,
  disabled,
  className,
  ...props
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn('switch', className)}
      {...props}
    >
      <span className="switch-thumb" aria-hidden />
    </button>
  );
}
