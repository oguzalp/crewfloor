import { z } from 'zod';
import { comparePriority, type TaskPriority } from './task-priority';
import { findCycle } from './workflows';

const label = z.string().trim().min(1).max(50);

/**
 * #106: labels that keep a task out of every batch unless the batch names its own. A setting
 * (`settings.batchHoldLabels`); none on a fresh install, `manual` and `gate` on older ones.
 */
export const BATCH_HOLD_LABELS_KEY = 'batchHoldLabels';
export const holdLabelsSchema = z.array(label).max(20);

/** Narrows the batch's tasks; every given field must match. */
export const batchFilterSchema = z
  .object({
    milestone: z.number().int().positive().optional(),
    labels: z.array(label).max(10).optional(),
    numbers: z.array(z.number().int().positive()).max(500).optional(),
    // #154: the tasks linked to this goal; the batch then runs the goal and closes it when all are done.
    goalId: z.guid().optional(),
  })
  .strict();
export type BatchFilter = z.infer<typeof batchFilterSchema>;

export const batchCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(100).default('Backlog'),
    // #93: omitted or null = every task on the board, from every source.
    sourceId: z.guid().nullable().default(null),
    filter: batchFilterSchema.default({}),
    projectId: z.guid(),
    workflowId: z.guid().optional(),
    // #222: instead of a workflow, one agent that does every task; finished tasks wait in review.
    agentId: z.guid().optional(),
    maxParallel: z.number().int().min(1).max(10).default(2),
    maxEscalations: z.number().int().min(1).max(20).default(2),
    // #106: omitted = the hold labels setting.
    excludeLabels: holdLabelsSchema.optional(),
    // #65: stay open and append tasks that match later; ends only by Cancel.
    rolling: z.boolean().default(false),
    // #93: take at most this many tasks (skipped ones do not count); null = no limit.
    maxTasks: z.number().int().min(1).max(500).nullable().default(null),
    start: z.boolean().default(false),
  })
  .refine((b) => !b.workflowId !== !b.agentId, 'Choose a workflow or an agent');
export type BatchCreate = z.input<typeof batchCreateSchema>;

export type BatchStatus = 'draft' | 'running' | 'paused' | 'done' | 'cancelled';
export type BatchItemStatus = 'pending' | 'waiting' | 'running' | 'done' | 'escalated' | 'skipped';
export type BatchPauseReason = 'escalations' | 'kill_switch' | 'budget' | 'blocked' | 'user';

export const batchPauseTitles: Record<BatchPauseReason, string> = {
  escalations: 'Batch paused: escalation limit reached',
  kill_switch: 'Batch paused: the kill switch holds its agents',
  budget: 'Batch paused: a run hit its budget',
  blocked: 'Batch paused: the remaining items wait on dependencies that are not done',
  user: 'Batch paused',
};

/** The inbox item of a paused batch: allow = Resume, deny = Cancel. */
export const batchApprovalSchema = z.object({
  kind: z.literal('batch'),
  batchId: z.guid(),
  reason: z.enum(['escalations', 'kill_switch', 'budget', 'blocked', 'user']),
  title: z.string(),
});
export type BatchApproval = z.infer<typeof batchApprovalSchema>;

export type BatchCandidate = {
  taskId: string;
  number: number | null;
  priority: TaskPriority;
  dependsOn: string[];
};

/**
 * Dependency order (Kahn), ties by priority (#227), issue number, then input order. Edges to tasks outside the
 * candidates do not order anything. `parallelism` = the widest dependency level. A cycle
 * returns its task ids instead of an order.
 */
export function orderBatch(
  candidates: BatchCandidate[],
): { order: string[]; parallelism: number } | { cycle: string[] } {
  const ids = new Set(candidates.map((c) => c.taskId));
  const deps = new Map(candidates.map((c) => [c.taskId, c.dependsOn.filter((d) => ids.has(d))]));
  const number = (c: BatchCandidate) => c.number ?? Number.MAX_SAFE_INTEGER;
  // The sort is stable, so the input order settles what is left.
  const ranked = [...candidates]
    .sort((a, b) => comparePriority(a.priority, b.priority) || number(a) - number(b))
    .map((c) => c.taskId);
  const level = new Map<string, number>();
  const order: string[] = [];
  while (order.length < ranked.length) {
    const next = ranked.find((id) => !level.has(id) && deps.get(id)!.every((d) => level.has(d)));
    if (!next) {
      const edges = [...deps].flatMap(([from, to]) => to.map((t) => [from, t] as const));
      const [from, to] = edges.find(([a, b]) => !level.has(a) && findCycle(edges, a, b))!;
      return { cycle: findCycle(edges, from, to)!.slice(0, -1) };
    }
    level.set(next, 1 + Math.max(0, ...deps.get(next)!.map((d) => level.get(d)!)));
    order.push(next);
  }
  const widths = new Map<number, number>();
  for (const l of level.values()) widths.set(l, (widths.get(l) ?? 0) + 1);
  return { order, parallelism: Math.max(0, ...widths.values()) };
}

export type BatchState = {
  status: BatchStatus;
  maxParallel: number;
  maxEscalations: number;
  escalations: number;
  /** A pause the caller found outside the items (kill switch, budget stop). */
  hold: 'kill_switch' | 'budget' | null;
  /** #222: a pending item waits for a task of this batch that a person still has to review. */
  inReview?: boolean;
};
export type BatchItemState = {
  taskId: string;
  position: number;
  priority: TaskPriority;
  status: BatchItemStatus;
};

/**
 * Which pending items start now. Pure: the caller loads, locks and writes. `openDeps` counts
 * each task's dependencies that are not done. The task's priority now decides, then its position,
 * so a task made urgent while the batch runs starts next (#227). Escalated items wait for a human and hold no slot.
 */
export function nextItems(
  batch: BatchState,
  items: BatchItemState[],
  openDeps: Record<string, number>,
): { start: string[]; pause: BatchPauseReason | null; done: boolean } {
  const idle = { start: [], pause: null, done: false };
  if (batch.status !== 'running') return idle;
  const active = items.filter((x) => x.status === 'running' || x.status === 'waiting').length;
  const pending = items
    .filter((x) => x.status === 'pending')
    .sort((a, b) => comparePriority(a.priority, b.priority) || a.position - b.position);
  if (!active && !pending.length) return { ...idle, done: true };
  if (batch.escalations >= batch.maxEscalations) return { ...idle, pause: 'escalations' };
  if (batch.hold) return { ...idle, pause: batch.hold };
  const ready = pending.filter((x) => !openDeps[x.taskId]).map((x) => x.taskId);
  const start = ready.slice(0, Math.max(0, batch.maxParallel - active));
  if (!active && !start.length && batch.inReview) return idle;
  if (!active && !start.length) return { ...idle, pause: 'blocked' };
  return { ...idle, start };
}

// #66: `checks` = a merge gate waiting for running checks; it tries again on its own.
// #100: `provider_limit` = a step waiting for the provider's usage limit to reset.
const automaticWaits = ['task_busy', 'no_agent', 'dependencies', 'checks', 'provider_limit'];

/** The batch item's status for its workflow instance; a wait for a human counts as escalated. */
export function itemStatusOf(instance: { status: string; reason: string | null }): {
  status: BatchItemStatus;
  reason: string | null;
} {
  const { status, reason } = instance;
  if (status === 'running') return { status: 'running', reason: null };
  if (status === 'done') return { status: 'done', reason: null };
  if (status === 'cancelled') return { status: 'skipped', reason: 'stopped' };
  if (status === 'waiting' && automaticWaits.includes(reason ?? ''))
    return { status: 'waiting', reason };
  return { status: 'escalated', reason };
}
