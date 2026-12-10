'use client';
import { useState } from 'react';
import { Archive, Download, ListOrdered, Plus } from 'lucide-react';
import { Button } from '../ui/button';
import { PageHeader } from '../ui/page-header';
import { cn } from '../ui/utils';
import { SearchBox, matching } from '../shell/common';
import { label, localTaskStatus } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { LocalTaskCard } from './local-task-card';
import { TASK_DRAG, TaskCard, taskStatuses } from './task-card';
import { TaskDrawer } from './task-drawer';
import { TaskDialog } from './task-dialog';
import { GoalsStrip } from './goals-strip';
import { BatchStrip } from './batch-strip';
import { RunBacklogDialog } from './run-backlog-dialog';
import { ImportDrawer } from './import-drawer';
import { ArchivedTasks } from './archived-tasks';

// Task board (#189): product tasks plus recently active local agents. Drag a card
// to another column to change its status; click it for the detail drawer.
export function TasksScreen() {
  const { snapshot, now, act, request } = useWorkspace();
  const [openId, setOpenId] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const move = (id: string, status: string) => {
    const task = snapshot.tasks.find((t) => t.id === id);
    if (task && task.status !== status)
      void act(() => request(`/tasks/${id}`, { status }, 'PATCH'), `Moved to ${label(status)}`);
  };
  const [query, setQuery] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [backlogOpen, setBacklogOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const archiveDone = () =>
    void act(
      () => request('/tasks/archive-done', {}),
      (r) => `${r.archived} done task${r.archived === 1 ? '' : 's'} archived`,
    );
  const localSessions = snapshot.sessions.filter(
    (s) =>
      !s.managed &&
      s.evidence === 'hook' &&
      now - new Date(s.lastSeen).getTime() < 60000 &&
      s.status !== 'unknown',
  );

  return (
    <div className="flex flex-col gap-4 p-6">
      <PageHeader
        title="Tasks"
        actions={
          <>
            <Button variant="ghost" onClick={() => setArchivedOpen(true)}>
              <Archive size={14} /> Archived
            </Button>
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Download size={14} /> Import
            </Button>
            <Button variant="outline" onClick={() => setBacklogOpen(true)}>
              <ListOrdered size={14} /> Run backlog
            </Button>
            <Button onClick={() => setDialogOpen(true)}>
              <Plus size={14} /> New task
            </Button>
          </>
        }
      />
      <GoalsStrip />
      <BatchStrip />
      <SearchBox value={query} onChange={setQuery} placeholder="Find a task…" />
      <div className="task-board">
        {taskStatuses.map((status) => {
          const tasks = snapshot.tasks.filter((t) => t.status === status);
          const locals = localSessions.filter((s) => localTaskStatus(s.status) === status);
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
                move(e.dataTransfer.getData(TASK_DRAG), status);
              }}
            >
              <div className="column-title">
                <span className={cn('status-dot', status === 'done' && 'online')} />
                <h3>{label(status)}</h3>
                <b>{tasks.length + locals.length}</b>
                {status === 'done' && tasks.length > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto"
                    aria-label="Archive done tasks"
                    title="Archive every done task"
                    onClick={archiveDone}
                  >
                    <Archive size={12} />
                  </Button>
                )}
              </div>
              {matching(locals, query).map((session) => (
                <LocalTaskCard key={session.id} session={session} />
              ))}
              {matching(tasks, query).map((task) => (
                <TaskCard key={task.id} task={task} onOpen={() => setOpenId(task.id)} />
              ))}
              {!tasks.length && !locals.length && (
                <div className="column-empty">Nothing here yet</div>
              )}
            </section>
          );
        })}
      </div>
      <TaskDrawer
        task={snapshot.tasks.find((t) => t.id === openId) ?? null}
        onClose={() => setOpenId(null)}
      />
      <TaskDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
      <RunBacklogDialog open={backlogOpen} onClose={() => setBacklogOpen(false)} />
      <ImportDrawer open={importOpen} onClose={() => setImportOpen(false)} />
      <ArchivedTasks open={archivedOpen} onClose={() => setArchivedOpen(false)} />
    </div>
  );
}
