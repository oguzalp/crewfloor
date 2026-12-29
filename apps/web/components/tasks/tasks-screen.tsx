'use client';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../ui/button';
import { Segmented } from '../ui/segmented';
import { SelectField } from '../ui/select-field';
import { SearchBox, matching } from '../shell/common';
import { label } from '../shell/lib/format';
import { setShellPref, useShellPrefs } from '../shell/lib/shell-prefs';
import { inProject, tasksInProject } from '../shell/lib/project-scope';
import { useWorkspace } from '../shell/workspace';
import { ArchivedTasks } from './archived-tasks';
import { GoalBar, RunsBar } from './board-bars';
import { GoalsView } from './goals-view';
import { ImportDrawer } from './import-drawer';
import { RunBacklogDialog } from './run-backlog-dialog';
import { TaskBoard } from './task-board';
import { TaskDialog } from './task-dialog';
import { TaskList } from './task-list';
import { inGoal, NO_GOAL, type TaskView } from './task-views';
import { TasksMenu, type TasksAction } from './tasks-menu';
import { useBatches } from './use-batches';

const views: { value: TaskView; label: string }[] = [
  { value: 'board', label: 'Board' },
  { value: 'list', label: 'List' },
  { value: 'goals', label: 'Goals' },
];

/** #226: one set of tasks as a board, a list or by goal; search and the goal filter fit all three. */
export function TasksScreen() {
  const { snapshot, act, request, selectedProject } = useWorkspace();
  // Tasks follow the top bar's project through their goal; those without a goal always show.
  const mine = tasksInProject(snapshot, selectedProject);
  const { tasksView: view } = useShellPrefs();
  const { batches: allBatches, setBatches } = useBatches();
  const batches = {
    batches: allBatches.filter((b) => inProject(selectedProject, b.project_id)),
    setBatches,
  };
  const [query, setQuery] = useState('');
  const [picked, setGoalId] = useState('');
  const [action, setAction] = useState<TasksAction | null>(null);
  // The goal a new task starts in; null while the dialog is closed.
  const [newIn, setNewIn] = useState<string | null>(null);
  const show = (next: TaskView) => setShellPref({ tasksView: next });
  const goal = mine.goals.find((g) => g.id === picked);
  // A goal deleted meanwhile filters nothing.
  const goalId = goal || picked === NO_GOAL ? picked : '';
  const move = (id: string, status: string) => {
    const task = snapshot.tasks.find((t) => t.id === id);
    if (task && task.status !== status)
      void act(() => request(`/tasks/${id}`, { status }, 'PATCH'), `Moved to ${label(status)}`);
  };
  const tasks = matching(mine.tasks, query).filter((t) => inGoal(t, goalId));

  return (
    <div className="flex flex-col gap-3 p-6">
      <div className="tasks-header">
        <h1 className="text-xl font-medium">Tasks</h1>
        <Segmented label="View" options={views} value={view} onChange={show} />
        <SearchBox value={query} onChange={setQuery} placeholder="Find a task…" />
        {mine.goals.length > 0 && (
          <SelectField
            aria-label="Show goal"
            className="tasks-goal"
            value={goalId}
            onChange={(e) => setGoalId(e.target.value)}
          >
            <option value="">All goals</option>
            {mine.goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
            <option value={NO_GOAL}>No goal</option>
          </SelectField>
        )}
        <div className="ml-auto flex gap-2">
          <TasksMenu onPick={setAction} />
          <Button onClick={() => setNewIn(goal?.id ?? '')}>
            <Plus size={14} /> New task
          </Button>
        </div>
      </div>
      {view !== 'goals' && (
        <>
          {goal && <GoalBar goal={goal} onOpen={() => show('goals')} />}
          <RunsBar batches={batches.batches} onOpen={() => show('goals')} />
        </>
      )}
      {view === 'board' && (
        <TaskBoard tasks={tasks} query={query} withLocal={!goalId} onMove={move} />
      )}
      {view === 'list' && <TaskList tasks={tasks} onMove={move} />}
      {view === 'goals' && (
        <GoalsView
          goals={mine.goals}
          tasks={tasks}
          goalId={goalId}
          searching={!!query}
          batches={batches}
          onAddTask={setNewIn}
          onBoard={(id) => {
            setGoalId(id);
            show('board');
          }}
        />
      )}
      <TaskDialog
        key={newIn}
        open={newIn !== null}
        goalId={newIn ?? ''}
        onClose={() => setNewIn(null)}
      />
      <RunBacklogDialog open={action === 'backlog'} onClose={() => setAction(null)} />
      <ImportDrawer open={action === 'import'} onClose={() => setAction(null)} />
      <ArchivedTasks open={action === 'archived'} onClose={() => setAction(null)} />
    </div>
  );
}
