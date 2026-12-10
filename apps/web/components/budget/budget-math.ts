import { BUDGET_TIME_ZONE } from '@crewfloor/shared';

const clamp = (x: number) => Math.min(100, Math.max(0, x));

/** Bar segment widths in percent; held is trimmed so spent + held never passes 100. */
export function budgetBar(b: {
  spentUsd: number;
  heldUsd: number;
  limitUsd: number;
  warnPct: number;
}) {
  if (b.limitUsd <= 0) {
    const spentPct = b.spentUsd > 0 ? 100 : 0;
    return { spentPct, heldPct: !spentPct && b.heldUsd > 0 ? 100 : 0, markerPct: clamp(b.warnPct) };
  }
  const spentPct = clamp((b.spentUsd / b.limitUsd) * 100);
  const heldPct = Math.min(100 - spentPct, clamp((b.heldUsd / b.limitUsd) * 100));
  return { spentPct, heldPct, markerPct: clamp(b.warnPct) };
}

const berlin = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUDGET_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const parts = (d: Date) =>
  Object.fromEntries(berlin.formatToParts(d).map((p) => [p.type, p.value])) as Record<
    string,
    string
  >;

/** 00:00 on the 1st of the current month in the budget time zone (CET or CEST). */
export function berlinMonthStart(now: Date): Date {
  const { year, month } = parts(now);
  for (const offset of ['+01:00', '+02:00']) {
    const start = new Date(`${year}-${month}-01T00:00:00${offset}`);
    const p = parts(start);
    if (p.day === '01' && p.hour === '00' && p.minute === '00') return start;
  }
  throw new Error(`No month start found for ${BUDGET_TIME_ZONE}`);
}
