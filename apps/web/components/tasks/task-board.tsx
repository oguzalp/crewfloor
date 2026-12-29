'use client';
import { useState } from 'react';
import { Archive } from 'lucide-react';
import { Button } from '../ui/button';
import { cn } from '../ui/utils';
import { matching } from '../shell/common';
import { label, localTaskStatus } from '../shell/lib/format';
import { tasksInProject } from '../shell/lib/project-scope';
import { useWorkspace } from '../shell/workspace';
import { LocalTaskCard } from './local-task-card';
import { TASK_DRAG, TaskCard } from './task-card';
import { inColumn, taskStatuses } from './task-views';

type Row = Record<string, any>;

/**
 * Task board (#189): the tasks by status, plus recently active local agents unless a goal is
 * picked (they belong to none). Drag a card to another column to change its status.
 */
export function TaskBoard({
  tasks,
  query,
  withLocal,
  onMove,
}: {
  tasks: Row[];
  query: string;
  withLocal: boolean;
  onMove: (id: string, status: string) => void;
}) {
  const { snapshot, now, act, request, selectedProject } = useWorkspace();
  const [dropOn, setDropOn] = useState<string | null>(null);
  const archiveDone = () =>
    void act(
      () => request('/tasks/archive-done', selectedProject ? { projectId: selectedProject } : {}),
      (r) => `${r.archived} done task${r.archived === 1 ? '' : 's'} archived`,
    );
  const localSessions = snapshot.sessions.filter(
    (s) =>
      withLocal &&
      !s.managed &&
      s.evidence === 'hook' &&
      now - new Date(s.lastSeen).getTime() < 60000 &&
      s.status !== 'unknown',
  );
  return (
    <div className="task-board">
      {taskStatuses.map((status) => {
        const mine = inColumn(tasks, status);
        const locals = matching(
          localSessions.filter((s) => localTaskStatus(s.status) === status),
          query,
        );
        return (
          <section
            className="task-column"
            key={status}
            aria-label={label(status)}
            data-drop-target={dropOn === status || undefined}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(TASK_DRAG)) return;
              e.preventDefault();
              setDropOn(status);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropOn(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDropOn(null);
              onMove(e.dataTransfer.getData(TASK_DRAG), status);
            }}
          >
            <div className="column-title">
              <span className={cn('status-dot', status === 'done' && 'online')} />
              <h3>{label(status)}</h3>
              <b>{mine.length + locals.length}</b>
              {status === 'done' &&
                tasksInProject(snapshot, selectedProject).tasks.some(
                  (t) => t.status === 'done',
                ) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto"
                    aria-label="Archive done tasks"
                    title={
                      selectedProject
                        ? 'Archive the done tasks shown for this project'
                        : 'Archive every done task'
                    }
                    onClick={archiveDone}
                  >
                    <Archive size={12} />
                  </Button>
                )}
            </div>
            {locals.map((session) => (
              <LocalTaskCard key={session.id} session={session} />
            ))}
            {mine.map((task) => (
              <TaskCard key={task.id} task={task} />
            ))}
            {!mine.length && !locals.length && <div className="column-empty">Nothing here yet</div>}
          </section>
        );
      })}
    </div>
  );
}
