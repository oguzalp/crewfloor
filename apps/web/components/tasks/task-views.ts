import { comparePriority } from '@crewfloor/shared';
import { taskCode } from './task-key';

type Row = Record<string, any>;
export const taskStatuses = ['new', 'in_progress', 'blocked', 'review', 'done'];
export type TaskView = 'board' | 'list' | 'goals';
export type SortKey = 'code' | 'title' | 'priority' | 'status' | 'goal';
export type Sort = { key: SortKey; desc: boolean };

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/**
 * The list's order (#226). Numbers inside text count as numbers (WEB-9 before WEB-10), statuses
 * follow the board's columns, equal rows go by priority (#227), and tasks without a goal come last in both directions.
 */
export function sortTasks(tasks: Row[], goals: Row[], { key, desc }: Sort) {
  const goalTitle = new Map(goals.map((g) => [g.id, g.title as string]));
  const goal = (t: Row) => goalTitle.get(t.goalId);
  const compare: Record<SortKey, (a: Row, b: Row) => number> = {
    code: (a, b) => collator.compare(taskCode(a), taskCode(b)),
    title: (a, b) => collator.compare(a.title, b.title),
    priority: (a, b) => comparePriority(a.priority, b.priority),
    status: (a, b) => taskStatuses.indexOf(a.status) - taskStatuses.indexOf(b.status),
    goal: (a, b) => collator.compare(goal(a) ?? '', goal(b) ?? ''),
  };
  return [...tasks].sort((a, b) => {
    if (key === 'goal' && !goal(a) !== !goal(b)) return goal(a) ? -1 : 1;
    return (
      (desc ? -1 : 1) * compare[key](a, b) ||
      comparePriority(a.priority, b.priority) ||
      collator.compare(a.title, b.title)
    );
  });
}

/** A board column's tasks (#227): higher priority first, otherwise in the order they came. */
export const inColumn = (tasks: Row[], status: string) =>
  tasks.filter((t) => t.status === status).sort((a, b) => comparePriority(a.priority, b.priority));

export const NO_GOAL = 'none';
/** The goal filter: every task, the ones without a goal, or one goal's. */
export const inGoal = (task: Row, goalId: string) =>
  !goalId || (goalId === NO_GOAL ? !task.goalId : task.goalId === goalId);

export type GoalGroup = { goal: Row | null; tasks: Row[] };
/** Goals as milestones: active ones first, each with its tasks by column and priority; then the tasks without one. */
export function groupByGoal(tasks: Row[], goals: Row[]): GoalGroup[] {
  const byColumn = [...tasks].sort(
    (a, b) =>
      taskStatuses.indexOf(a.status) - taskStatuses.indexOf(b.status) ||
      comparePriority(a.priority, b.priority),
  );
  const ordered = [...goals].sort(
    (a, b) => Number(b.status === 'active') - Number(a.status === 'active'),
  );
  const loose = byColumn.filter((t) => !t.goalId);
  return [
    ...ordered.map((goal) => ({ goal, tasks: byColumn.filter((t) => t.goalId === goal.id) })),
    ...(loose.length ? [{ goal: null, tasks: loose }] : []),
  ];
}
