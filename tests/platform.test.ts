import { describe, it, expect } from 'vitest';
import {
  assignTaskSchema,
  handoffSchema,
  handoffText,
  reportProgressSchema,
  requestApprovalSchema,
} from '../packages/shared/src/platform';

describe('platform tool bodies (#47)', () => {
  it('accepts a hand-off and renders it for the next step', () => {
    const h = handoffSchema.parse({ summary: 'Fixed', verdict: 'pass', payload: { pr: 12 } });
    expect(handoffText(h)).toBe('Fixed\n\n{\n  "pr": 12\n}');
    expect(handoffText({ summary: 'Only text' })).toBe('Only text');
  });

  it('refuses unknown fields, bad verdicts and oversized payloads', () => {
    expect(handoffSchema.safeParse({ summary: 'x', extra: 1 }).success).toBe(false);
    expect(handoffSchema.safeParse({ summary: 'x', verdict: 'maybe' }).success).toBe(false);
    expect(handoffSchema.safeParse({ summary: '' }).success).toBe(false);
    const payload = { blob: 'x'.repeat(20001) };
    expect(handoffSchema.safeParse({ summary: 'x', payload }).success).toBe(false);
  });

  it('bounds progress, approvals and assignments', () => {
    expect(reportProgressSchema.safeParse({ text: 'Half', percent: 50 }).success).toBe(true);
    expect(reportProgressSchema.safeParse({ text: 'Over', percent: 101 }).success).toBe(false);
    expect(requestApprovalSchema.safeParse({ approvalId: 'nope', question: 'Ok?' }).success).toBe(
      false,
    );
    const assign = assignTaskSchema.parse({
      requestId: '00000000-0000-4000-8000-000000000001',
      title: 'Write tests',
      agentOrRole: 'QA',
    });
    expect(assign.brief).toBe('');
  });
});
