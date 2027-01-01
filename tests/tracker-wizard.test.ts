import { describe, expect, it } from 'vitest';
import { taskSourceInputSchema, type TrackerKind } from '../packages/shared/src/index';
import { configChanged } from '../apps/web/components/settings/tracker-wizard/config-changed';
import {
  draftFromSource,
  newDraft,
  toConfig,
  withContainer,
} from '../apps/web/components/settings/tracker-wizard/draft';
import {
  githubLabelChoices,
  githubNames,
  linearNames,
} from '../apps/web/components/settings/tracker-wizard/names';
import { stepProblem } from '../apps/web/components/settings/tracker-wizard/step-problem';

const connectionId = '7f9c2b1e-1111-4222-8333-944455556666';
const configs: Record<TrackerKind, Record<string, unknown>> = {
  github: {
    owner: 'octo',
    repo: 'hello',
    match: 'any_label',
    labels: ['agent'],
    milestone: 3,
    statusLabels: {},
  },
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
    expect(stepProblem(2, { ...draft, container: 'a/b' })).toContain('Pick a label');
    const github = { ...draft, container: 'a/b' };
    expect(stepProblem(2, { ...github, match: 'every_issue' })).toBe('');
    const labels = Array.from({ length: 51 }, (_, i) => `l${i}`);
    expect(stepProblem(2, { ...github, labels })).toBe('Pick at most 50 labels.');
    expect(stepProblem(2, { ...github, labels: labels.slice(0, 50) })).toBe('');
    expect(stepProblem(2, { ...github, labels, match: 'every_issue' })).toBe('');
    expect(stepProblem(2, { ...newDraft('linear'), labels: labels.slice(0, 11) })).toBe(
      'Pick at most 10 labels.',
    );
    expect(stepProblem(2, { ...newDraft('notion'), filterProperty: 'Owner' })).toContain('value');
  });

  it('needs every issue to be asked for by name, and then sends no labels', () => {
    const base = { kind: 'github', name: 'x', connectionId };
    const draft = { ...newDraft('github', 'x'), container: 'octo/hello', labels: ['bug'] };
    const config = toConfig({ ...draft, match: 'every_issue' });
    expect(config).toMatchObject({ match: 'every_issue', labels: [] });
    expect(taskSourceInputSchema.safeParse({ ...base, config }).success).toBe(true);
    const unfiltered = { ...base, config: { owner: 'octo', repo: 'hello' } };
    expect(taskSourceInputSchema.safeParse(unfiltered).success).toBe(false);
    // A source saved before `match` keeps needing all of its labels.
    const old = { kind: 'github', config: { owner: 'octo', repo: 'hello', labels: ['a', 'b'] } };
    expect(toConfig(draftFromSource(old))).toMatchObject({ match: 'all_labels' });
  });

  it('pre-fills GitHub status labels from the repository, else with new ones', () => {
    const labels = (...ids: string[]) => ids.map((id) => ({ id, name: id }));
    const repo = labels('area:review', 'blocked', 'type:bug');
    // GitHub's own statuses cover all but blocked.
    expect(githubNames(repo, [], true)).toEqual({ blocked: 'blocked' });
    expect(githubNames(repo, [], false)).toEqual({
      in_progress: 'in progress',
      review: 'in review',
      blocked: 'blocked',
    });
    expect(githubNames(labels('status: In-Progress', 'needs-review'), [], false)).toMatchObject({
      in_progress: 'status: In-Progress',
      review: 'needs-review',
    });
    // A filter label is never a status label: swapping it would drop the issue from the import.
    expect(githubNames(repo, ['blocked'], true)).not.toHaveProperty('blocked');
    expect(githubLabelChoices(repo, ['type:bug']).map((x) => x.name)).toEqual([
      'in progress (new label)',
      'in review (new label)',
      'area:review',
      'blocked',
    ]);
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
