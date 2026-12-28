import { z } from 'zod';

/** #227: a task's priority, first to start first. The API and the web app sort by this order. */
export const taskPriorities = ['urgent', 'high', 'medium', 'low', 'none'] as const;
export const taskPrioritySchema = z.enum(taskPriorities);
export type TaskPriority = z.infer<typeof taskPrioritySchema>;

export const taskPriorityLabels: Record<TaskPriority, string> = {
  urgent: 'Urgent',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  none: 'No priority',
};

/** Negative when `a` starts before `b`; 0 leaves the order to the caller. */
export const comparePriority = (a: TaskPriority, b: TaskPriority) =>
  taskPriorities.indexOf(a) - taskPriorities.indexOf(b);
