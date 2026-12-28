'use client';
import { useState } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { Button } from '../ui/button';
import { SelectField } from '../ui/select-field';
import { label } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { TaskLink } from './task-link';
import { PrioritySelect } from './task-priority';
import { TaskRun } from './task-run';
import { TaskWaits } from './task-waits';
import { sortTasks, taskStatuses, type Sort, type SortKey } from './task-views';

type Row = Record<string, any>;
const columns: [SortKey, string][] = [
  ['code', 'Number'],
  ['title', 'Task'],
  ['priority', 'Priority'],
  ['status', 'Status'],
  ['goal', 'Goal'],
];
const PAGE = 100;

/** #226: the same tasks as the board, one per row, sorted by the column you pick. */
export function TaskList({
  tasks,
  onMove,
}: {
  tasks: Row[];
  onMove: (id: string, status: string) => void;
}) {
  const { snapshot } = useWorkspace();
  const [sort, setSort] = useState<Sort>({ key: 'status', desc: false });
  const [shown, setShown] = useState(PAGE);
  const rows = sortTasks(tasks, snapshot.goals, sort);
  const goalTitle = (id: string) => snapshot.goals.find((g) => g.id === id)?.title;
  return (
    <>
      <div className="task-table-wrap">
        <table className="task-table" aria-label="Tasks">
          <thead>
            <tr>
              {columns.map(([key, name]) => {
                const on = sort.key === key;
                const Arrow = sort.desc ? ArrowDown : ArrowUp;
                return (
                  <th
                    key={key}
                    scope="col"
                    aria-sort={on ? (sort.desc ? 'descending' : 'ascending') : undefined}
                  >
                    <button type="button" onClick={() => setSort({ key, desc: on && !sort.desc })}>
                      {name} {on && <Arrow size={12} aria-hidden />}
                    </button>
                  </th>
                );
              })}
              <th scope="col">Now</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, shown).map((task) => (
              <tr key={task.id}>
                <td>
                  <TaskLink task={task} />
                </td>
                <th scope="row">
                  <TaskLink task={task} label={`Open task ${task.title}`}>
                    {task.title}
                  </TaskLink>
                </th>
                <td>
                  <PrioritySelect task={task} />
                </td>
                <td>
                  <SelectField
                    aria-label={`Status of ${task.title}`}
                    value={task.status}
                    onChange={(e) => onMove(task.id, e.target.value)}
                  >
                    {taskStatuses.map((s) => (
                      <option key={s} value={s}>
                        {label(s)}
                      </option>
                    ))}
                  </SelectField>
                </td>
                <td className="text-muted">{goalTitle(task.goalId) ?? 'No goal'}</td>
                <td>
                  <span className="flex flex-col">
                    <TaskWaits task={task} />
                    <TaskRun taskId={task.id} />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="subtle">No tasks here.</p>}
      {rows.length > shown && (
        <Button variant="ghost" className="self-center" onClick={() => setShown(shown + PAGE)}>
          Show {Math.min(PAGE, rows.length - shown)} more of {rows.length}
        </Button>
      )}
    </>
  );
}
