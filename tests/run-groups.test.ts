import { describe, expect, it } from 'vitest';
import { groupRuns } from '../apps/web/components/runs/run-groups';
import { changedFile } from '../apps/web/components/runs/run-files';

describe('run list groups (#223)', () => {
  it('groups by what a run needs, keeps the order and leaves empty groups out', () => {
    const runs = ['completed', 'running', 'waiting_approval', 'failed', 'dispatching'].map(
      (status, id) => ({ id, status }),
    );
    expect(groupRuns(runs).map((g) => [g.name, g.runs.map((r) => r.id)])).toEqual([
      ['Needs you', [2]],
      ['Working', [1, 4]],
      ['Finished', [0, 3]],
    ]);
    expect(groupRuns([])).toEqual([]);
  });
});

describe('changedFile (#223)', () => {
  it('finds an absolute path in the diff, only on a whole folder name', () => {
    const paths = ['src/a.ts', 'a.ts'];
    expect(changedFile(paths, '/wt/run/src/a.ts')).toBe('src/a.ts');
    expect(changedFile(['a.ts'], 'a.ts')).toBe('a.ts');
    expect(changedFile(['a.ts'], '/wt/data.ts')).toBeUndefined();
  });
});
