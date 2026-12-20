/** An open task as the CEO context sees it (#136). */
export type CeoTask = {
  id: string;
  title: string;
  key: string | null;
  status: string;
  labels: string[];
  milestone: number | null;
  createdAt: string | Date;
  // Titles (or refs, while not imported) of the unfinished tasks this one waits on.
  waitsOn: string[];
  // Open tasks that wait on this one.
  blocks: number;
  // An open workflow instance or a queued or running run is already on it.
  busy: boolean;
};

/** Whether the "next task" rule may pick it: open, nothing on it, nothing to wait for. */
export const isStartable = (t: CeoTask) =>
  (t.status === 'new' || t.status === 'in_progress') && !t.busy && t.waitsOn.length === 0;

const time = (v: string | Date) => new Date(v).getTime();

/**
 * The next-task rule (#136): startable tasks first; among them the ones blocking the most open
 * tasks, then the lowest milestone (none last), then the oldest. The rest keep the same order.
 */
export function rankTasks<T extends CeoTask>(tasks: T[]): T[] {
  return [...tasks].sort(
    (a, b) =>
      Number(isStartable(b)) - Number(isStartable(a)) ||
      b.blocks - a.blocks ||
      (a.milestone ?? Infinity) - (b.milestone ?? Infinity) ||
      time(a.createdAt) - time(b.createdAt),
  );
}

export const nextTask = <T extends CeoTask>(tasks: T[]): T | null =>
  rankTasks(tasks).find(isStartable) ?? null;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Keys that appear in the message as a whole word, case-insensitively: `ALP-444.` matches
 * `ALP-444`, `#123` never matches `#12`. Keys come from the task sources, never a fixed pattern.
 */
export function namedKeys(message: string, keys: string[]) {
  return keys.filter((key) =>
    new RegExp(`(^|[^A-Za-z0-9])${escape(key)}(?![A-Za-z0-9])`, 'i').test(message),
  );
}
