import { describe, expect, it } from 'vitest';
import { taskSourceInputSchema, type TrackerKind } from '../packages/shared/src/index';
import {
  configChanged,
  draftFromSource,
  linearNames,
  newDraft,
  toConfig,
  withContainer,
} from '../apps/web/components/settings/tracker-wizard/draft';
import { stepProblem } from '../apps/web/components/settings/tracker-wizard/step-problem';

const connectionId = '7f9c2b1e-1111-4222-8333-944455556666';
const configs: Record<TrackerKind, Record<string, unknown>> = {
  github: { owner: 'octo', repo: 'hello', labels: ['agent'], milestone: 3, statusLabels: {} },
  linear: {
    teamKey: 'ENG',
    projectId: connectionId,
    labels: [],
    excludeLabels: ['manual'],
    excludeStates: ['Backlog'],
    statusStates: { review: 'In Review' },
  },
  jira: {
    site: 'acme.atlassian.net',
    email: 'dev@example.com',
    projectKey: 'ENG',
    labels: ['a'],
    statuses: ['To Do'],
    statusMap: { 'In Review': 'review' },
  },
  asana: { projectGid: '1200', section: null, tag: 'agent', statusMap: {} },
  notion: {
    databaseId: 'a8aec43384f447ed84390e8e42c2e089',
    statusProperty: 'Status',
    filterProperty: 'Owner',
    filterValue: 'Agents',
    statusMap: { Done: 'done' },
  },
};

describe('tracker wizard draft', () => {
  it.each(Object.entries(configs))(
    'opens a saved %s source and saves it unchanged',
    (kind, config) => {
      const source = { kind, name: 'x', connectionId, config };
      const draft = draftFromSource(source);
      expect(toConfig(draft)).toEqual(config);
      expect(configChanged(source, draft)).toBe(false);
      expect(taskSourceInputSchema.safeParse({ ...source, config: toConfig(draft) }).success).toBe(
        true,
      );
    },
  );

  it('treats a stored config without newer keys, or reordered lists, as unchanged', () => {
    const old = { kind: 'linear', config: { teamKey: 'ENG', projectId: connectionId } };
    expect(configChanged(old, draftFromSource(old))).toBe(false);
    const jira = { kind: 'jira', config: { ...configs.jira, labels: ['a', 'b'] } };
    expect(configChanged(jira, { ...draftFromSource(jira), labels: ['b', 'a'] })).toBe(false);
    expect(configChanged(jira, { ...draftFromSource(jira), labels: ['a'] })).toBe(true);
  });

  it('drops filters and mapping when another container is picked', () => {
    const draft = draftFromSource({ kind: 'github', config: configs.github });
    expect(withContainer(draft, 'octo/hello')).toBe(draft);
    expect(withContainer(draft, 'octo/other')).toMatchObject({ labels: [], milestone: '' });
  });

  it('names what is missing before a step can be left', () => {
    const draft = { ...newDraft('github', 'x'), connectionId };
    expect(stepProblem(0, draft)).toBe('');
    expect(stepProblem(0, newDraft('github'))).toBe('Enter a name.');
    for (const interval of ['', '0', '1.5', '1441'])
      expect(stepProblem(0, { ...draft, interval })).toContain('1 to 1440');
    const jira = { ...draft, kind: 'jira' as const, site: 'acme.atlassian.net' };
    expect(stepProblem(0, { ...jira, site: '' }, true)).toBe('Enter the Jira site.');
    expect(stepProblem(0, jira)).toBe('Enter the account email.');
    expect(stepProblem(0, jira, true)).toBe('');
    expect(stepProblem(1, draft)).toContain('Pick');
    expect(stepProblem(2, { ...draft, container: 'a/b' })).toBe('Pick a label or a milestone.');
    expect(stepProblem(2, { ...newDraft('notion'), filterProperty: 'Owner' })).toContain('value');
  });

  it('pre-fills Linear states from their types and names', () => {
    const state = (id: string, type: string) => ({ id, name: id, extra: { type } });
    const states = [
      state('Todo', 'unstarted'),
      state('In Review', 'started'),
      state('Doing', 'started'),
      state('Blocked', 'started'),
    ];
    expect(linearNames(states)).toEqual({
      in_progress: 'Doing',
      review: 'In Review',
      blocked: 'Blocked',
    });
    expect(linearNames([state('Todo', 'unstarted')])).toEqual({});
  });
});
