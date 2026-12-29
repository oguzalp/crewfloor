import { z } from 'zod';
import { DAY, instant } from './usage';
import { BUCKET_COUNT, usageBucketSchema, type UsageBucket } from './usage-series';

/**
 * `GET /api/v1/metrics/agents`: [from, to), default the last 30 days, at most 366 days. With
 * `bucket` the period is the last `count` calendar buckets instead (30 days, 12 weeks or 12 months
 * when left out), the running one included, and `team` is filled.
 */
export const agentMetricsQuerySchema = z
  .object({
    from: instant.optional(),
    to: instant.optional(),
    bucket: usageBucketSchema.optional(),
    count: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict()
  .refine((q) => !q.bucket || (!q.from && !q.to), 'Use bucket or from and to, not both')
  .refine((q) => !q.count || q.bucket, 'count needs a bucket')
  .transform(({ from, to = new Date(), bucket, count }) => ({
    bucket,
    count: bucket && (count ?? BUCKET_COUNT[bucket]),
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

/** The whole team in the last buckets; a task several agents worked on counts once. */
export interface TeamMetrics {
  bucket: UsageBucket;
  /** First day of each bucket, oldest first; `series` has one entry per bucket. */
  buckets: string[];
  series: Omit<AgentMetricsDay, 'day'>[];
  successRate: number | null;
  /** The same number of buckets before, up to the same point. */
  previousSuccessRate: number | null;
  mergedTasks: number;
  /** null while any merge is not checked for a revert yet. */
  revertedMerges: number | null;
  medianTimeToDoneSeconds: number | null;
}

export interface AgentMetricsReport {
  from: string;
  to: string;
  timeZone: string;
  agents: AgentMetrics[];
  /** Only for a query with `bucket`. */
  team?: TeamMetrics;
}
