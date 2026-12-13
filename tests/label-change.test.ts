import { describe, expect, it } from 'vitest';
import { applyLabelChange } from '../apps/runner/src/tracker-http';

describe('applyLabelChange (#94)', () => {
  it('adds and removes ignoring case, keeps kept labels, and says when nothing changes', () => {
    expect(
      applyLabelChange(
        ['Bug', 'ready', 'p2'],
        { addLabels: ['manual', 'bug'], removeLabels: ['P2', 'Ready'] },
        ['ready'],
      ),
    ).toEqual(['Bug', 'ready', 'manual']);
    expect(applyLabelChange(['a'], { addLabels: ['A'], removeLabels: ['b'] })).toBeUndefined();
  });
});
