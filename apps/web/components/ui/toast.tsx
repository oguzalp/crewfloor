import * as React from 'react';
import { cn } from './utils';

/** Static-positioned toast for the /design showcase; the live app's toast keeps using `.toast` directly. */
export function Toast({ className, ...props }: React.ComponentProps<'div'>) {
  return <div className={cn('toast', 'toast-static', className)} {...props} />;
}
