import { describe, expect, it } from 'vitest';
import type { Runner } from '@crewfloor/shared';
import {
  canDeleteRunner,
  deletePrompt,
  liveRunners,
  revokedNotice,
  revokePrompt,
  runnerChoices,
  runnerSetup,
  signInLabel,
} from '../apps/web/components/settings/runners';
import { settingsSection } from '../apps/web/components/settings/settings-sections';

const runner = (over: Partial<Runner>): Runner => ({
  id: crypto.randomUUID(),
  name: 'This machine',
  prefix: null,
  isDefault: true,
  online: true,
  lastSeenAt: null,
  createdAt: '2026-12-08T00:00:00Z',
  revokedAt: null,
  projectCount: 0,
  protocolVersion: null,
  providers: {},
  projectRoots: [],
  canSetUp: false,
  setupPending: false,
  signIn: null,
  signInOwner: null,
  ...over,
});

it('says whose CLI sign-ins a runner has (#272)', () => {
  expect(signInLabel(runner({ signIn: 'off' }))).toBe('Off');
  expect(signInLabel(runner({ signIn: 'mine', signInOwner: 'oguz' }))).toBe('Yours');
  expect(signInLabel(runner({ signIn: 'other', signInOwner: 'ada' }))).toBe('ada');
});

describe('runners panel (#67)', () => {
  it('puts the one-time token into the setup command', () => {
    expect(runnerSetup('cf_run_abc')).toBe(
      'API_URL=https://<your-crewfloor-host> RUNNER_TOKEN=cf_run_abc PROJECT_ROOTS=/path/to/projects pnpm runner',
    );
  });
  it('confirms a revoke by naming its projects, and reports the runs it interrupted', () => {
    expect(revokePrompt({ name: 'Build box', projectCount: 1 })).toBe(
      'Revoke Build box? Its next request is refused. Every active run of its 1 project ends interrupted and is not retried.',
    );
    expect(revokePrompt({ name: 'B', projectCount: 2 })).toContain('its 2 projects');
    expect(revokedNotice({ interrupted: 0, failed: 0 })).toBe('Runner revoked; 0 runs interrupted');
    expect(revokedNotice({ interrupted: 1, failed: 2 })).toBe(
      'Runner revoked; 1 run interrupted, 2 could not be interrupted (see the API log)',
    );
  });
  it('offers the project dialog runner select only with more than one live runner', () => {
    const only = [runner({}), runner({ isDefault: false, revokedAt: '2026-12-08T01:00:00Z' })];
    expect(liveRunners(only)).toHaveLength(1);
    expect(liveRunners([...only, runner({ isDefault: false })])).toHaveLength(2);
  });
  it('offers Delete only on added runners that are not the default', () => {
    expect(canDeleteRunner({ isDefault: false, prefix: 'cf_run_abcde' })).toBe(true);
    expect(canDeleteRunner({ isDefault: true, prefix: 'cf_run_abcde' })).toBe(false);
    expect(canDeleteRunner({ isDefault: false, prefix: null })).toBe(false);
    expect(deletePrompt({ name: 'Build box' })).toContain('Delete Build box?');
  });
  it('keeps the current runner in a project’s choices when it is revoked', () => {
    const live = runner({});
    const gone = runner({ isDefault: false, revokedAt: '2026-12-08T01:00:00Z' });
    expect(runnerChoices([live, gone], gone.id)).toEqual([live, gone]);
    expect(runnerChoices([live, gone], live.id)).toEqual([live]);
  });
  it('is a settings section', () => {
    expect(settingsSection('runners')?.label).toBe('Runners');
  });
});
