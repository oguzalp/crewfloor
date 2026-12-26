import { z } from 'zod';

export const usageBucketSchema = z.enum(['day', 'week', 'month']);
export type UsageBucket = z.infer<typeof usageBucketSchema>;
/** How many buckets a chart shows when the caller names no count: 30 days, 12 weeks, 12 months. */
export const BUCKET_COUNT: Record<UsageBucket, number> = { day: 30, week: 12, month: 12 };

/** `GET /api/v1/usage/series`: the last `count` calendar buckets, the running one included. */
export const usageSeriesQuerySchema = z
  .object({
    by: z.enum(['agent', 'model', 'runtime']).default('agent'),
    bucket: usageBucketSchema.default('day'),
    count: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict()
  .transform((q) => ({ ...q, count: q.count ?? BUCKET_COUNT[q.bucket] }));
export type UsageSeriesQuery = z.infer<typeof usageSeriesQuerySchema>;

export interface UsageTotals {
  /** Runs that reported usage; a run that used two models counts once. */
  runs: number;
  /** Price-book cost, or what the provider charged where the price book has no price. */
  costUsd: number;
  estimatedCostUsd: number;
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  /** Input, output, cache write and cache read together. */
  tokens: number;
  /** Usage rows with neither a price nor a charged cost: their cost is missing, not zero. */
  unpricedRows: number;
}
export interface UsageSeriesGroup extends UsageTotals {
  /** Agent id, model or runtime; null for runs without an agent. */
  key: string | null;
  label: string;
  /** One value per entry of `buckets`. */
  costSeries: number[];
  tokenSeries: number[];
}
export interface UsageSeriesReport {
  by: UsageSeriesQuery['by'];
  bucket: UsageBucket;
  from: string;
  to: string;
  timeZone: string;
  /** First calendar day of each bucket in `timeZone`, oldest first; empty buckets included. */
  buckets: string[];
  /** Largest cost first. */
  groups: UsageSeriesGroup[];
  total: UsageTotals & { costSeries: number[]; tokenSeries: number[]; runSeries: number[] };
  /** The same number of buckets before, up to the same point in the running bucket. */
  previous: UsageTotals;
  /** Ended runs in the period that reported no usage. */
  unknownRuns: number;
}
