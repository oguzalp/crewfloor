import { describe, it, expect } from 'vitest';
import type { RunUsageSummary } from '@crewfloor/shared';
import { differingEstimate, usageLine, usageLines } from '../apps/web/components/runs/run-usage';

const row = {
  model: 'claude-sonnet-4-5',
  inputTokens: 1200,
  outputTokens: 340,
  cacheWriteTokens: 1000,
  cacheWrite1hTokens: 250,
  cacheReadTokens: 5000,
  costUsd: 0.0123,
  providerCostUsd: 0.0123,
};

describe('run usage lines', () => {
  it('splits cache writes into 5m and 1h and formats tokens and cost', () => {
    expect(usageLine(row)).toEqual({
      model: 'claude-sonnet-4-5',
      input: '1,200',
      output: '340',
      cacheRead: '5,000',
      cacheWrite5m: '750',
      cacheWrite1h: '250',
      cost: '$0.0123',
      estimate: null,
    });
  });

  it('shows unreported counters as a dash and a missing price as unpriced', () => {
    const line = usageLine({
      ...row,
      model: '',
      cacheWriteTokens: null,
      cacheWrite1hTokens: null,
      cacheReadTokens: null,
      costUsd: null,
      providerCostUsd: null,
    });
    expect(line).toMatchObject({
      model: 'Unknown model',
      cacheRead: '—',
      cacheWrite5m: '—',
      cacheWrite1h: '—',
      cost: 'Unpriced',
      estimate: null,
    });
    // No 1h split reported: every cache write counts as 5-minute.
    expect(usageLine({ ...row, cacheWrite1hTokens: null }).cacheWrite5m).toBe('1,000');
  });

  it('shows the provider estimate only when it differs from the recorded cost', () => {
    expect(differingEstimate(0.5, 0.5000004)).toBeNull();
    expect(differingEstimate(0.5, 0.52)).toBe('$0.5200');
    expect(differingEstimate(null, 0.52)).toBe('$0.5200');
    expect(differingEstimate(0.5, null)).toBeNull();
  });

  it('returns null when the run reported no usage', () => {
    const none: RunUsageSummary = {
      status: 'unknown',
      costUsd: null,
      providerCostUsd: null,
      billing: null,
      rows: [],
    };
    expect(usageLines(none)).toBeNull();
    expect(usageLines(undefined)).toBeNull();
    expect(usageLines({ ...none, status: 'reported', rows: [row] })).toHaveLength(1);
  });
});
