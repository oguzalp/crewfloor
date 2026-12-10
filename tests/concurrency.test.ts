import { describe, expect, it } from 'vitest';
import { agentFieldsSchema, concurrencySchema } from '../packages/shared/src/index';

describe('concurrency settings (#46)', () => {
  it('defaults to two parallel runs and accepts 1..16', () => {
    expect(concurrencySchema.parse({})).toEqual({ maxRuns: 2 });
    expect(concurrencySchema.parse({ maxRuns: 16 }).maxRuns).toBe(16);
    for (const maxRuns of [0, 17, 2.5, '3'])
      expect(concurrencySchema.safeParse({ maxRuns }).success).toBe(false);
  });

  it('gives agents one parallel run by default and accepts 1..8', () => {
    const base = { name: 'Ada', runtime: 'claude' };
    expect(agentFieldsSchema.parse(base).maxConcurrentRuns).toBe(1);
    expect(agentFieldsSchema.parse({ ...base, maxConcurrentRuns: 8 }).maxConcurrentRuns).toBe(8);
    for (const maxConcurrentRuns of [0, 9])
      expect(agentFieldsSchema.safeParse({ ...base, maxConcurrentRuns }).success).toBe(false);
  });
});
