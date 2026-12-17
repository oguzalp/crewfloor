import { describe, expect, it } from 'vitest';
import { decisionLabel } from '../apps/web/components/runs/decided-approvals';

const row = { id: 'a', resolvedAt: null, title: 'Bash', recorded: true };

describe('decisionLabel (#13)', () => {
  it('names the person, an automatic refusal, an old row and an expiry', () => {
    expect(decisionLabel({ ...row, decision: 'allow', decidedBy: 'alice' })).toBe(
      'Allowed by alice',
    );
    expect(decisionLabel({ ...row, decision: 'deny', decidedBy: null })).toBe(
      'Refused automatically',
    );
    expect(decisionLabel({ ...row, decision: 'deny', decidedBy: null, recorded: false })).toBe(
      'Decided before Crewfloor recorded who',
    );
    expect(decisionLabel({ ...row, decision: 'expired', decidedBy: null })).toBe('Expired');
  });
});
