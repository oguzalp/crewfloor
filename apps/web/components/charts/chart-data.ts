import type { UsageBucket, UsageSeriesGroup } from '@crewfloor/shared';

/** Coloured groups in one chart; the rest is summed as Other. */
export const CHART_SLOTS = 6;
export const OTHER = 'other';

export interface ChartSeries {
  id: string;
  label: string;
  /** A CSS colour, always a token. */
  color: string;
  values: number[];
}

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
/** 1,234,567 as "1.2M". */
export const compactNumber = (n: number) => compact.format(n);

/** Axis ticks: whole dollars where they are whole. */
export const usdTick = (x: number) =>
  Number.isInteger(x) ? `$${x.toLocaleString('en')}` : `$${x.toFixed(2)}`;

/** "26 Dec", or "Dec 26" for the month December 2026. */
export function bucketLabel(day: string, bucket: UsageBucket) {
  const date = new Date(`${day}T00:00:00Z`);
  const month = date.toLocaleDateString('en', { month: 'short', timeZone: 'UTC' });
  return bucket === 'month' ? `${month} ${day.slice(2, 4)}` : `${date.getUTCDate()} ${month}`;
}

/** The same, long enough to stand alone in a tooltip. */
export function bucketTitle(day: string, bucket: UsageBucket) {
  const year = day.slice(0, 4);
  if (bucket === 'month') return `${bucketLabel(day, bucket).slice(0, 3)} ${year}`;
  return `${bucket === 'week' ? 'Week of ' : ''}${bucketLabel(day, bucket)} ${year}`;
}

export const groupId = (g: { key: string | null; label: string }) => g.key ?? `none:${g.label}`;

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/**
 * The groups that get a colour: the largest by their share of cost or of tokens, whichever is
 * higher, so switching the measure shows the same groups.
 */
export function topGroups(groups: UsageSeriesGroup[]) {
  const cost = sum(groups.map((g) => g.costUsd)) || 1;
  const tokens = sum(groups.map((g) => g.tokens)) || 1;
  const share = (g: UsageSeriesGroup) => Math.max(g.costUsd / cost, g.tokens / tokens);
  return [...groups].sort((a, b) => share(b) - share(a)).slice(0, CHART_SLOTS);
}

export type Slots = Record<string, number>;

/** Keeps every group's earlier colour while it is free; new groups take the lowest free one. */
export function assignSlots(previous: Slots, ids: string[]): Slots {
  const next: Slots = {};
  const taken = new Set<number>();
  const take = (id: string, slot: number) => {
    next[id] = slot;
    taken.add(slot);
  };
  for (const id of ids)
    if (previous[id] !== undefined && !taken.has(previous[id])) take(id, previous[id]);
  for (const id of ids)
    if (next[id] === undefined)
      take(
        id,
        Array.from({ length: CHART_SLOTS }, (_, i) => i).find((i) => !taken.has(i))!,
      );
  // Groups that are not shown now keep their memory for when they come back.
  return { ...previous, ...next };
}

/** Coloured series in slot order, then what is left as one grey series. */
export function chartSeries(
  groups: UsageSeriesGroup[],
  measure: 'costSeries' | 'tokenSeries',
  slots: Slots,
  name: (g: UsageSeriesGroup) => string = (g) => g.label,
): ChartSeries[] {
  const top = topGroups(groups);
  const rest = groups.filter((g) => !top.includes(g));
  const series = top
    .sort((a, b) => slots[groupId(a)] - slots[groupId(b)])
    .map((g) => ({
      id: groupId(g),
      label: name(g),
      color: `var(--chart-${slots[groupId(g)] + 1})`,
      values: g[measure],
    }));
  if (rest.length)
    series.push({
      id: OTHER,
      label: rest.length === 1 ? name(rest[0]) : `Other (${rest.length})`,
      color: 'var(--chart-other)',
      values: rest[0][measure].map((_, i) => sum(rest.map((g) => g[measure][i]))),
    });
  return series;
}
