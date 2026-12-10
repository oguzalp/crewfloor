import { describe, it, expect } from 'vitest';
import { agentMetricsQuerySchema } from '../packages/shared/src/index';

describe('GET /metrics/agents query (#59a)', () => {
  it('defaults to the 30 days before `to`', () => {
    const q = agentMetricsQuerySchema.parse({ to: '2027-06-30T00:00:00Z' });
    expect(q.from.toISOString()).toBe('2027-05-31T00:00:00.000Z');
    const now = agentMetricsQuerySchema.parse({});
    expect(Date.now() - now.to.getTime()).toBeLessThan(5000);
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
  ])('refuses %j', (query, message) => {
    const result = agentMetricsQuerySchema.safeParse(query);
    expect(result.success).toBe(false);
    expect(result.error!.issues[0].message).toContain(message);
  });
});
