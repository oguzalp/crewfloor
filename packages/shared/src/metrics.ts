import { z } from 'zod';
import { DAY, instant } from './usage';

/** `GET /api/v1/metrics/agents`: [from, to), default the last 30 days, at most 366 days. */
export const agentMetricsQuerySchema = z
  .object({ from: instant.optional(), to: instant.optional() })
  .strict()
  .transform(({ from, to = new Date() }) => ({
    to,
    from: from ?? new Date(to.getTime() - 30 * DAY),
  }))
  .refine((q) => q.from <= q.to, 'from must not be after to')
  .refine((q) => q.to.getTime() - q.from.getTime() <= 366 * DAY, 'The range is at most 366 days');
export type AgentMetricsQuery = z.infer<typeof agentMetricsQuerySchema>;

/** A number and the runs it came from (newest first, at most METRIC_RUN_IDS). null = no data. */
export interface Metric {
  value: number | null;
  runIds: string[];
}
export const METRIC_RUN_IDS = 50;

/** Terminal runs the agent started on one day in BUDGET_TIME_ZONE; days without runs are left out. */
export interface AgentMetricsDay {
  day: string;
  completed: number;
  failed: number;
  interrupted: number;
}

export interface AgentMetrics {
  agentId: string;
  name: string;
  completed: Metric;
  failed: Metric;
  interrupted: Metric;
  /** completed ÷ (completed + failed + interrupted). */
  successRate: Metric;
  /** Share of `pass` verdicts on the agent's judged work. */
  reviewPassRate: Metric;
  /** `fail` verdicts on the agent's work at a step whose fail target goes `back`. */
  qaReturns: Metric;
  mergedTasks: Metric;
  /** null when any counted run has no priced cost. */
  costPerMergedTaskUsd: Metric;
  /** Merged tasks in the period whose merge was later reverted (#174); null when any is not checked yet. */
  revertedMerges: Metric;
  medianTimeToDoneSeconds: Metric;
  daily: AgentMetricsDay[];
}

export interface AgentMetricsReport {
  from: string;
  to: string;
  timeZone: string;
  agents: AgentMetrics[];
}
