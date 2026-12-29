import { describe, it, expect } from 'vitest';
import { agentMetricsQuerySchema, usageSeriesQuerySchema } from '../packages/shared/src/index';
import { bucketStart } from '../apps/api/src/team-metrics';

describe('GET /usage/series query (#201)', () => {
  it('defaults to 30 days, 12 weeks and 12 months', () => {
    expect(usageSeriesQuerySchema.parse({})).toEqual({ by: 'agent', bucket: 'day', count: 30 });
    expect(usageSeriesQuerySchema.parse({ bucket: 'week' }).count).toBe(12);
    expect(usageSeriesQuerySchema.parse({ bucket: 'month' }).count).toBe(12);
    expect(usageSeriesQuerySchema.parse({ count: '62' }).count).toBe(62);
  });
  it.each([{ bucket: 'year' }, { count: '0' }, { count: '101' }, { by: 'task' }, { from: 'x' }])(
    'refuses %j',
    (query) => expect(usageSeriesQuerySchema.safeParse(query).success).toBe(false),
  );
});

describe('bucketStart', () => {
  it('starts weeks on Monday, also across a new year', () => {
    expect(bucketStart('2027-01-03', 'week')).toBe('2026-12-28');
    expect(bucketStart('2027-01-04', 'week')).toBe('2027-01-04');
    expect(bucketStart('2027-01-04', 'month')).toBe('2027-01-01');
    expect(bucketStart('2027-01-04', 'day')).toBe('2027-01-04');
  });
});

describe('GET /metrics/agents query (#59a)', () => {
  it('defaults to the 30 days before `to`', () => {
    const q = agentMetricsQuerySchema.parse({ to: '2027-06-30T00:00:00Z' });
    expect(q.from.toISOString()).toBe('2027-05-31T00:00:00.000Z');
    const now = agentMetricsQuerySchema.parse({});
    expect(Date.now() - now.to.getTime()).toBeLessThan(5000);
  });

  it('takes the running bucket alone, and a full chart without a count', () => {
    expect(agentMetricsQuerySchema.parse({ bucket: 'week', count: '1' }).count).toBe(1);
    expect(agentMetricsQuerySchema.parse({ bucket: 'week' }).count).toBe(12);
    expect(agentMetricsQuerySchema.parse({}).count).toBeUndefined();
  });

  it('takes dates and datetimes with an offset', () => {
    const q = agentMetricsQuerySchema.parse({
      from: '2027-06-01',
      to: '2027-06-08T02:00:00+02:00',
    });
    expect([q.from.toISOString(), q.to.toISOString()]).toEqual([
      '2027-06-01T00:00:00.000Z',
      '2027-06-08T00:00:00.000Z',
    ]);
  });

  it.each([
    [{ from: 'yesterday' }, 'Use an ISO date or datetime'],
    [{ from: '2027-06-08', to: '2027-06-01' }, 'from must not be after to'],
    [{ from: '2026-01-01', to: '2027-06-01' }, 'The range is at most 366 days'],
    [{ groupBy: 'agent' }, 'Unrecognized key'],
    [{ count: '1' }, 'count needs a bucket'],
    [{ bucket: 'day', count: '0' }, 'Too small'],
    [{ bucket: 'week', from: '2027-06-01' }, 'Use bucket or from and to, not both'],
  ])('refuses %j', (query, message) => {
    const result = agentMetricsQuerySchema.safeParse(query);
    expect(result.success).toBe(false);
    expect(result.error!.issues[0].message).toContain(message);
  });
});
