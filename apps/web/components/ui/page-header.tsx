import { type ReactNode } from 'react';
import { cn } from './utils';

/** A screen's one h1, with an optional line below and actions on the right, or under it when they do not fit. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className={cn('flex flex-col gap-1', description && 'min-w-0 flex-1 basis-72')}>
        <h1 className="text-xl font-medium">{title}</h1>
        {description && <p className="text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
