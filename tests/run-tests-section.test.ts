import { describe, expect, it } from 'vitest';
import { suiteSummary } from '../apps/web/components/runs/run-tests';

const unit = {
  id: '1',
  suite: 'unit',
  passed: 8,
  failed: 2,
  skipped: 1,
  coverage: 81.5,
  failures: [{ name: 'login 500s', message: 'expected 200' }],
  command: 'pnpm test',
};

describe('Run page Tests section (#10)', () => {
  it('summarises a suite', () => {
    expect(suiteSummary(unit)).toBe('8 passed · 2 failed · 1 skipped · 81.5% coverage');
    expect(suiteSummary({ ...unit, failed: 0, skipped: 0, coverage: null })).toBe(
      '8 passed · 0 failed',
    );
  });
});
