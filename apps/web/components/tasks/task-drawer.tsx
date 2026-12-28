'use client';
import Link from 'next/link';
import { ArrowUpRight, Play, RefreshCw } from 'lucide-react';
import { Button } from '../ui/button';
import { Drawer } from '../ui/drawer';
import { EmptyState } from '../ui/empty-state';
import { Markdown } from '../ui/markdown';
import { SelectField } from '../ui/select-field';
import { ended, label, short } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { taskStatuses } from './task-views';
import { TaskDeliverables } from './task-deliverables';
import { TaskComments } from './task-comments';
import { TaskPushes } from './task-pushes';
import { mergeRuns, useRunsPage } from '../runs/use-runs-page';
import { TaskActions } from './task-actions';
import { TaskDependencies } from './task-dependencies';
import { TaskWorkflow } from './task-workflow';
import { EditedHere } from './edited-here';
import { taskCode } from './task-key';
import { PrioritySelect } from './task-priority';

type Row = Record<string, any>;

/** The Launch prompt for a task: its title, tracker link and brief (#22). */
export function taskPrompt(task: Row) {
  return [`Work on this task: ${task.title}`, task.externalUrl, task.description?.trim()]
    .filter(Boolean)
    .join('\n\n');
}

/** The agent of the task's newest run, else of the newest run overall; only active agents. */
export function lastAgentId(taskRuns: Row[], allRuns: Row[], agents: Row[]) {
  const active = new Set(agents.filter((a) => !a.archivedAt).map((a) => a.id));
  return [...taskRuns, ...allRuns].find((r) => r.agentId && active.has(r.agentId))?.agentId as
    string | undefined;
}

/** Task detail (#189): description, status, goal, the tracker thread (#220) and the task's runs. */
export function TaskDrawer({ task, onClose }: { task: Row | null; onClose: () => void }) {
  const { snapshot, act, request, openLaunch } = useWorkspace();
  const patch = (body: Row) => void act(() => request(`/tasks/${task!.id}`, body, 'PATCH'));
  // The snapshot holds the newest 200 runs; older runs of this task come from the server.
  const older = useRunsPage({ taskId: task?.id }, !!task);
  const runs = task
    ? mergeRuns(
        snapshot.runs.filter((r) => r.taskId === task.id),
        older.runs,
      )
    : [];
  // #20: the newest run that ended with a reply, so the task shows what was done.
  const latest = runs.find((r) => r.reply && ended(r.status));
  return (
    <Drawer
      open={!!task}
      onOpenChange={(v) => !v && onClose()}
      title={task?.title ?? 'Task'}
      size="lg"
      resizeKey="task"
      description={task ? taskCode(task) : undefined}
    >
      {task && (
        <div className="flex flex-col gap-6 p-6">
          <TaskActions task={task} onClose={onClose} />
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <label className="field">
              Status
              <SelectField
                aria-label={`Status of ${task.title}`}
                value={task.status}
                onChange={(e) => patch({ status: e.target.value })}
              >
                {taskStatuses.map((s) => (
                  <option key={s} value={s}>
                    {label(s)}
                  </option>
                ))}
              </SelectField>
            </label>
            <label className="field">
              Priority
              <PrioritySelect task={task} />
            </label>
            <label className="field">
              Goal
              <SelectField
                aria-label={`Goal of ${task.title}`}
                value={task.goalId ?? ''}
                onChange={(e) => patch({ goalId: e.target.value || null })}
              >
                <option value="">No goal</option>
                {snapshot.goals.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title}
                  </option>
                ))}
              </SelectField>
            </label>
          </div>
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">Description</h3>
            {task.labels?.length > 0 && (
              <div className="flex flex-wrap gap-1" aria-label="Labels">
                {task.labels.map((l: string) => (
                  <span key={l} className="task-chip">
                    {l}
                    {/* #93: every task's labels are edited on the board. */}
                    <button
                      type="button"
                      className="ml-1 text-muted hover:text-foreground"
                      aria-label={`Remove label ${l}`}
                      onClick={() => patch({ labels: task.labels.filter((x: string) => x !== l) })}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <EditedHere task={task} onReset={patch} />
            {task.description ? (
              <Markdown text={task.description} />
            ) : (
              <p className="subtle">No additional context</p>
            )}
          </section>
          <TaskDeliverables key={`files-${task.id}`} task={{ id: task.id, status: task.status }} />
          {task.externalId && (
            <>
              <Button
                size="sm"
                variant="ghost"
                className="self-start"
                onClick={() =>
                  void act(
                    () => request(`/task-sources/${task.sourceId}/sync-now`, {}),
                    'Sync requested',
                  )
                }
              >
                <RefreshCw size={12} /> Sync now
              </Button>
              <TaskPushes key={task.id} taskId={task.id} />
            </>
          )}
          {/* #94: local tasks keep their own thread; a tracker task's goes to its tracker. */}
          <TaskComments taskId={task.id} local={!task.externalId} />
          <TaskDependencies key={`deps-${task.id}`} task={task} />
          <TaskWorkflow task={task} />
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Runs</h3>
              <Button
                size="sm"
                onClick={() => {
                  onClose();
                  // #22: start from the task's brief and the agent that last worked on it.
                  openLaunch({
                    taskId: task.id,
                    prompt: taskPrompt(task),
                    agentId: lastAgentId(runs, snapshot.runs, snapshot.agents),
                  });
                }}
              >
                <Play size={12} /> Start linked run
              </Button>
            </div>
            {latest && (
              <div className="run-reply" aria-label="Latest result">
                <small className="text-muted-foreground">
                  Latest result · <Link href={`/runs/${latest.id}`}>{short(latest.id)}</Link>
                </small>
                <Markdown text={latest.reply} />
              </div>
            )}
            {runs.length ? (
              runs.map((r) => (
                <Link className="task-run-link" key={r.id} href={`/runs/${r.id}`}>
                  {r.provider} · {label(r.status)} <ArrowUpRight size={12} />
                </Link>
              ))
            ) : (
              <EmptyState icon={Play} title="No runs yet." className="py-6" />
            )}
            {older.hasMore && (
              <Button size="sm" variant="ghost" disabled={older.busy} onClick={older.more}>
                Load older runs
              </Button>
            )}
          </section>
        </div>
      )}
    </Drawer>
  );
}
