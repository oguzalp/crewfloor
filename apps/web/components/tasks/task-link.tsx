'use client';
import type { MouseEvent, ReactNode } from 'react';
import { cn } from '../ui/utils';
import { openTask, taskHref } from './task-address';
import { taskCode } from './task-key';

type Row = Record<string, any>;

/** #226: opens the task beside the current page; its number unless other content is given. */
export function TaskLink({
  task,
  children,
  className,
  label,
}: {
  task: Row;
  children?: ReactNode;
  className?: string;
  label?: string;
}) {
  const open = (e: MouseEvent) => {
    // A new tab or window gets the plain address.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openTask(task.id);
  };
  return (
    <a
      href={taskHref(task.id)}
      onClick={open}
      draggable={false}
      aria-label={label}
      className={cn(children ? 'task-title' : 'task-code', className)}
    >
      {children ?? taskCode(task)}
    </a>
  );
}
