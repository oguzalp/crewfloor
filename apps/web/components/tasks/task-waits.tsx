'use client';
import { TaskLink } from './task-link';

type Row = Record<string, any>;

/** #226: "Waits for WEB-91", each a link; a task its tracker names but nobody imported has none. */
export function TaskWaits({ task }: { task: Row }) {
  const waits: Row[] = task.waitsFor ?? [];
  if (!waits.length) return null;
  return (
    <span className="task-waits">
      Waits for{' '}
      {waits.slice(0, 2).map((w, i) => (
        <span key={w.ref} title={w.title ?? 'Not imported yet'}>
          {i > 0 && ', '}
          {w.taskId ? <TaskLink task={{ id: w.taskId, externalUrl: w.externalUrl }} /> : w.ref}
        </span>
      ))}
      {waits.length > 2 && ` and ${waits.length - 2} more`}
    </span>
  );
}
