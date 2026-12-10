import { describe, expect, it } from 'vitest';
import { visibleSections } from '../apps/web/components/settings/settings-sections';

const ids = (role?: Parameters<typeof visibleSections>[0]) =>
  visibleSections(role).map((s) => s.id);

describe('settings sections by role (#66)', () => {
  it('shows Members to the owner only and Audit to admin and up', () => {
    expect(ids('owner')).toEqual(expect.arrayContaining(['members', 'audit']));
    expect(ids('admin')).toContain('audit');
    expect(ids('admin')).not.toContain('members');
    for (const role of ['member', 'viewer'] as const) {
      expect(ids(role)).not.toContain('audit');
      expect(ids(role)).not.toContain('members');
    }
  });
  it('hides role-gated sections until the role is known', () => {
    expect(ids(undefined)).not.toContain('audit');
    expect(ids(undefined)).toContain('account');
  });
});
