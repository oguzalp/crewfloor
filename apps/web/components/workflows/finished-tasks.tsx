'use client';
import { formatDateTime } from '../../lib/format-date';
import { useEffect, useState } from 'react';
import { Button } from '../ui/button';
import { SelectField } from '../ui/select-field';
import { SearchBox } from '../shell/common';
import { relative } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { TaskLink } from '../tasks/task-link';
import { finishedLabel, loopsUsed, type FinishedTask } from './instance-model';
import { FINISHED_PAGE, useFinished, type FinishedFilter } from './use-finished';

const exact = (at: string) => formatDateTime(at);

/** #239: the tasks that finished a workflow, one row per task, found by name, result or time. */
export function FinishedTasks(props: {
  workflowId: string;
  version: string | null;
  onPath: (instanceId: string) => void;
  onChanged: () => void;
}) {
  const { act, request, loading } = useWorkspace();
  const [typed, setTyped] = useState('');
  const [filter, setFilter] = useState<FinishedFilter>({ q: '', status: '', days: '' });
  useEffect(() => {
    const timer = setTimeout(
      () => setFilter((f) => (f.q === typed.trim() ? f : { ...f, q: typed.trim() })),
      250,
    );
    return () => clearTimeout(timer);
  }, [typed]);
  const { page, more, busy } = useFinished(props.workflowId, filter, props.version);
  const runAgain = (task: FinishedTask) =>
    void act(
      () => request(`/workflows/${props.workflowId}/instances`, { taskId: task.taskId }),
      'Workflow started again; the task is under Open',
    ).then(props.onChanged);
  const filtered = Object.values(filter).some(Boolean);
  return (
    <div className="flex flex-col gap-3">
      <div className="tasks-header">
        <SearchBox value={typed} onChange={setTyped} placeholder="Find a finished task…" />
        <SelectField
          aria-label="Result"
          className="tasks-goal"
          value={filter.status}
          onChange={(e) => setFilter({ ...filter, status: e.target.value })}
        >
          <option value="">All results</option>
          <option value="done">Done</option>
          <option value="cancelled">Cancelled</option>
        </SelectField>
        <SelectField
          aria-label="Finished in"
          className="tasks-goal"
          value={filter.days}
          onChange={(e) => setFilter({ ...filter, days: e.target.value })}
        >
          <option value="">Any time</option>
          <option value="1">Last 24 hours</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
        </SelectField>
      </div>
      {page && page.tasks.length > 0 && (
        <div className="task-table-wrap">
          <table className="task-table" aria-label="Finished tasks">
            <thead>
              <tr>
                {['Number', 'Task', 'Result', 'Loops', 'Finished'].map((name) => (
                  <th key={name} scope="col">
                    {name}
                  </th>
                ))}
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {page.tasks.map((t) => (
                <tr key={t.taskId}>
                  <td>
                    <TaskLink task={{ id: t.taskId, externalUrl: t.externalUrl }} />
                  </td>
                  <th scope="row">
                    <TaskLink task={{ id: t.taskId }} label={`Open task ${t.title}`}>
                      {t.title}
                    </TaskLink>
                    <EarlierTries task={t} onPath={props.onPath} />
                  </th>
                  <td
                    className={
                      t.status === 'done' ? 'text-[var(--status-done-text)]' : 'text-muted'
                    }
                  >
                    {finishedLabel(t.status)}
                  </td>
                  <td className="text-muted">{loopsUsed(t.loops)}</td>
                  <td className="nowrap text-muted" title={exact(t.finishedAt)}>
                    {relative(t.finishedAt)}
                  </td>
                  <td>
                    <span className="flex justify-end gap-3">
                      <button
                        type="button"
                        className="text-link"
                        aria-label={`Show the path of ${t.title}`}
                        onClick={() => props.onPath(t.id)}
                      >
                        Show path
                      </button>
                      <button
                        type="button"
                        className="text-link"
                        aria-label={`Run ${t.title} again`}
                        disabled={loading}
                        onClick={() => runAgain(t)}
                      >
                        Run again
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page && !page.tasks.length && (
        <p className="py-8 text-center text-sm text-muted">
          {filtered ? 'No finished task matches.' : 'No task has finished this workflow yet.'}
        </p>
      )}
      {page && page.tasks.length > 0 && (
        <div className="flex items-center gap-3 text-sm text-muted">
          <span role="status">
            {page.tasks.length} of {page.total}
          </span>
          {page.nextCursor && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void more()}>
              Show {Math.min(FINISHED_PAGE, page.total - page.tasks.length)} more
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** A task that ran the workflow before: how often, and each earlier try when opened. */
function EarlierTries({
  task,
  onPath,
}: {
  task: FinishedTask;
  onPath: (instanceId: string) => void;
}) {
  if (!task.earlier.length) return null;
  return (
    <details className="text-xs text-muted">
      <summary className="cursor-pointer">{task.earlier.length + 1} tries</summary>
      <ul>
        {task.earlier.map((e) => (
          <li key={e.id} className="flex gap-2 py-1">
            <span title={exact(e.finishedAt)}>
              {finishedLabel(e.status)} {relative(e.finishedAt)}
            </span>
            <button type="button" className="text-link" onClick={() => onPath(e.id)}>
              Show path
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
