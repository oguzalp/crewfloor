import { describe, it, expect } from 'vitest';
import { taskKey } from '../apps/web/components/tasks/task-key';

describe('taskKey (#24)', () => {
  it('reads the tracker id from the link', () => {
    expect(
      taskKey({
        externalUrl: 'https://linear.app/alpine-space/issue/ALP-93/ask-ui-response-interrupted',
      }),
    ).toBe('ALP-93');
    expect(taskKey({ externalUrl: 'https://linear.app/example/issue/eng-1/synthetic' })).toBe(
      'ENG-1',
    );
    expect(taskKey({ externalUrl: 'https://github.com/o/r/issues/12' })).toBe('#12');
    expect(taskKey({ externalUrl: 'https://acme.atlassian.net/browse/ENG-4' })).toBe('ENG-4');
  });
  it('is null for local tasks and unknown links', () => {
    expect(taskKey({ externalUrl: null })).toBeNull();
    expect(taskKey({})).toBeNull();
    expect(taskKey({ externalUrl: 'https://app.asana.com/0/1/2' })).toBeNull();
  });
});
