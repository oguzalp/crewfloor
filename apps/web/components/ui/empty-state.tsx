import { type ReactNode } from 'react';
import { type LucideIcon, Layers3 } from 'lucide-react';
import { cn } from './utils';

/** What a list or panel shows when it has nothing yet. */
export function EmptyState({
  icon: Icon = Layers3,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col items-center gap-2 py-16 text-center', className)}>
      <span className="flex size-10 items-center justify-center rounded-full bg-panel-2 text-muted">
        <Icon size={20} />
      </span>
      <h3 className="text-md font-medium">{title}</h3>
      {description && <p className="max-w-sm text-sm text-muted">{description}</p>}
      {action}
    </div>
  );
}
