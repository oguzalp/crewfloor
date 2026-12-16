import { describe, expect, it, vi } from 'vitest';
import { denialBudget } from '../apps/runner/src/denial-budget';
import { describeAction, withPermissions } from '../apps/runner/src/permissions';
import { disallowedFor } from '../apps/runner/src/claude-sdk';
import { deniedReport, DEFAULT_MAX_DENIALS } from '../packages/shared/src/unattended';
import { stepReportSchema } from '../packages/shared/src/platform';
import { workflowSchema } from '../packages/shared/src/workflows';
import type { AdapterContext, Permissions } from '../packages/shared/src/index';

const perms = (level: 'allow' | 'ask' | 'deny'): Permissions => ({
  read: 'allow',
  write: 'allow',
  bash: level,
  push: 'deny',
  merge: 'deny',
  external: 'allow',
});
const ctx = (extra: Partial<AdapterContext> = {}): AdapterContext => ({
  signal: new AbortController().signal,
  emit: vi.fn(async () => {}),
  approve: vi.fn(async () => true),
  ...extra,
});

describe('#109 denial budget', () => {
  it('aborts at the limit and keeps the refused actions', () => {
    const b = denialBudget(2);
    b.add('Bash: rm -rf x');
    expect(b.stopped).toBe(false);
    b.add('Bash: curl y');
    expect(b.stopped).toBe(true);
    expect(b.signal.aborted).toBe(true);
    b.add('Bash: ignored after the stop');
    expect(b.denied).toEqual(['Bash: rm -rf x', 'Bash: curl y']);
  });

  it('counts nothing for an attended run', () => {
    const b = denialBudget(null);
    for (let i = 0; i < 10; i++) b.add('Bash');
    expect(b.stopped).toBe(false);
    expect(b.denied).toEqual([]);
  });
});

describe('#109 refused actions reach the budget', () => {
  it('describes a shell call by its command and anything else by its tool', () => {
    expect(
      describeAction({ toolName: 'Bash', input: { command: '  git push origin main ' } }),
    ).toBe('Bash: git push origin main');
    expect(describeAction({ toolName: 'WebFetch', input: { url: 'x' } })).toBe('WebFetch');
    expect(describeAction({ method: 'item/fileChange/requestApproval' })).toBe(
      'item/fileChange/requestApproval',
    );
    expect(describeAction({ toolName: 'Bash', input: { command: 'x'.repeat(300) } })).toHaveLength(
      'Bash: '.length + 120,
    );
  });

  it('reports a deny, and an unattended ask, but not an allow or an attended ask', async () => {
    const onDenied = vi.fn();
    const call = { toolName: 'Bash', input: { command: 'make' } };
    await withPermissions(perms('deny'), ctx({ onDenied })).approve(call);
    await withPermissions(perms('ask'), ctx({ onDenied, unattended: true })).approve(call);
    expect(onDenied.mock.calls).toEqual([['Bash: make'], ['Bash: make']]);
    onDenied.mockClear();
    await withPermissions(perms('allow'), ctx({ onDenied })).approve(call);
    await withPermissions(perms('ask'), ctx({ onDenied })).approve(call);
    expect(onDenied).not.toHaveBeenCalled();
  });
});

describe('#109 unattended runs', () => {
  it('drop the question tool from the model, once, and only when unattended', () => {
    expect(disallowedFor({ unattended: true })).toEqual(['AskUserQuestion']);
    expect(
      disallowedFor({ unattended: true, disallowedTools: ['WebFetch', 'AskUserQuestion'] }),
    ).toEqual(['WebFetch', 'AskUserQuestion']);
    expect(disallowedFor({ disallowedTools: ['WebFetch'] })).toEqual(['WebFetch']);
    expect(disallowedFor({})).toEqual([]);
  });

  it('stop with a valid blocked report that asks about each refused action', () => {
    const report = deniedReport(['Bash: git push', 'WebFetch']);
    expect(stepReportSchema.parse(report)).toMatchObject({
      status: 'blocked',
      questions: ['Allow Bash: git push?', 'Allow WebFetch?'],
    });
    expect(report.summary).toMatch(/^Stopped after 2 refused actions/);
    expect(deniedReport(Array.from({ length: 40 }, (_, i) => `t${i}`)).questions).toHaveLength(20);
  });

  it('keep the per-workflow limit between 1 and 50, default 5', () => {
    const base = {
      name: 'Loop',
      projectId: '00000000-0000-4000-8000-000000000000',
      steps: [
        {
          name: 'Dev',
          targetKind: 'agent',
          target: '00000000-0000-4000-8000-000000000001',
          promptTemplate: 'x',
          transition: { on_complete: { end: true } },
        },
      ],
    };
    const ok = workflowSchema.safeParse(base);
    expect(ok.success && ok.data.maxDenials).toBe(DEFAULT_MAX_DENIALS);
    expect(workflowSchema.safeParse({ ...base, maxDenials: 0 }).success).toBe(false);
    expect(workflowSchema.safeParse({ ...base, maxDenials: 51 }).success).toBe(false);
  });
});
