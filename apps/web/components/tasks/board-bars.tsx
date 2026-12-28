'use client';
import { Target } from 'lucide-react';
import { Button } from '../ui/button';
import { isOpen } from './use-batches';

type Row = Record<string, any>;

/** Above the board or list while it shows one goal. */
export function GoalBar({ goal, onOpen }: { goal: Row; onOpen: () => void }) {
  return (
    <div className="board-bar">
      <Target size={14} aria-hidden className="shrink-0 text-accent" />
      <b className="truncate font-medium">{goal.title}</b>
      <span className="whitespace-nowrap text-muted">
        {goal.doneCount}/{goal.taskCount} done
        {goal.targetDate ? ` · due ${goal.targetDate}` : ''}
      </span>
      <Button size="sm" variant="ghost" className="ml-auto" onClick={onOpen}>
        Open goal
      </Button>
    </div>
  );
}

/** One line for all goal and backlog runs, so the board keeps its place; details are in Goals. */
export function RunsBar({ batches, onOpen }: { batches: Row[]; onOpen: () => void }) {
  const open = batches.filter(isOpen);
  if (!open.length) return null;
  const paused = open.filter((b) => b.status === 'paused').length;
  const running = open.length - paused;
  const counts = [running && `${running} running`, paused && `${paused} paused`].filter(Boolean);
  const text = open.length === 1 ? open[0].status : counts.join(' · ');
  return (
    <div className="board-bar" role="group" aria-label="Goal and backlog runs">
      <span className="truncate">
        {open.length === 1 ? open[0].name : `${open.length} goal and backlog runs`}
      </span>
      <span className={paused ? 'text-status-paused' : 'text-muted'}>{text}</span>
      <Button size="sm" variant="ghost" className="ml-auto" onClick={onOpen}>
        Show
      </Button>
    </div>
  );
}
