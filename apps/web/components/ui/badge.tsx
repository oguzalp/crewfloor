import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from './utils';

const variants = cva('badge', {
  variants: {
    variant: {
      default: '',
      working: 'badge-working',
      tool: 'badge-tool',
      waiting: 'badge-waiting',
      stopped: 'badge-stopped',
      done: 'badge-done',
      idle: 'badge-idle',
      paused: 'badge-paused',
    },
  },
  defaultVariants: { variant: 'default' },
});

export function Badge({
  className,
  variant,
  ...props
}: React.ComponentProps<'span'> & VariantProps<typeof variants>) {
  return <span className={cn(variants({ variant }), className)} {...props} />;
}
