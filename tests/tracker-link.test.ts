import { describe, expect, it } from 'vitest';
import { linkTargets } from '../packages/shared/src/index';
import { importLink } from '../scripts/tasks.mjs';

const source = (id: string, kind: string, config: Record<string, unknown> = {}) => ({
  id,
  kind,
  config,
});
const sources = [
  source('gh', 'github', { owner: 'Octo', repo: 'Hello' }),
  source('gh2', 'github', { owner: 'octo', repo: 'other' }),
  source('li', 'linear', { teamKey: 'ENG' }),
  source('ji', 'jira', { site: 'acme.atlassian.net', projectKey: 'ENG' }),
  source('as', 'asana', { projectGid: '1' }),
  source('no', 'notion'),
  source('local', 'local'),
];
const targets = (input: string) =>
  linkTargets(input, sources)?.map((t) => `${t.sourceId}:${t.ref}`) ?? null;
const page = 'a1b2c3d4'.repeat(4);

describe('linkTargets (#222)', () => {
  it.each([
    ['https://github.com/octo/hello/issues/12', ['gh:12']],
    [' https://linear.app/acme/issue/eng-3/some-title ', ['li:ENG-3']],
    ['https://acme.atlassian.net/browse/ENG-4', ['ji:ENG-4']],
    ['https://acme.atlassian.net/jira/projects/ENG/boards/1?selectedIssue=ENG-5', ['ji:ENG-5']],
    ['eng-6', ['li:ENG-6', 'ji:ENG-6']],
    ['https://app.asana.com/0/999/12345/f', ['as:12345']],
    ['https://app.asana.com/1/77/project/999/task/12345', ['as:12345']],
    [`https://www.notion.so/acme/Fix-the-bug-${page}`, [`no:${page}`]],
    [`https://www.notion.so/acme/${'f'.repeat(32)}?v=1&p=${page}`, [`no:${page}`]],
  ])('reads %s', (input, expected) => expect(targets(input)).toEqual(expected));

  it('returns nothing for a repository, project or site no source covers', () => {
    expect(targets('https://github.com/octo/nope/issues/1')).toEqual([]);
    expect(targets('https://evil.atlassian.net/browse/ENG-1')).toEqual([]);
    expect(targets('OPS-1')).toEqual([]);
  });

  it('refuses what is not an issue link or key', () => {
    for (const input of [
      'hello',
      'http://github.com/octo/hello/issues/1',
      'https://github.com/octo/hello/pull/1',
      'https://github.com.evil.test/octo/hello/issues/1',
      'https://evil-notion.so/' + page,
    ])
      expect(targets(input), input).toBeNull();
  });
});

describe('pnpm tasks import', () => {
  const account = { username: 'u', password: 'secret-password' };
  const fake = (replies: Record<string, [number, object]>) => {
    const calls: { path: string; cookie?: string }[] = [];
    const request = (async (url: string, init: { headers: Record<string, string> }) => {
      const path = url.split('/api/v1/')[1];
      calls.push({ path, cookie: init.headers.cookie });
      const [status, body] = replies[path] ?? [200, {}];
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'set-cookie': 'sid=abc; HttpOnly' },
      });
    }) as unknown as typeof fetch;
    return { calls, request };
  };

  it('signs in, imports with the session and signs out', async () => {
    const { calls, request } = fake({ 'task-imports': [202, { added: 1, title: 'Fix' }] });
    const done = await importLink('http://127.0.0.1:4310', 'ENG-1', account, request);
    expect(done).toEqual({ added: 1, title: 'Fix' });
    expect(calls.map((c) => [c.path, c.cookie])).toEqual([
      ['auth/login', undefined],
      ['task-imports', 'sid=abc'],
      ['auth/logout', 'sid=abc'],
    ]);
  });

  it('shows the API error and still signs out', async () => {
    const { calls, request } = fake({ 'task-imports': [404, { error: 'No tracker' }] });
    await expect(importLink('http://localhost:4310', 'x', account, request)).rejects.toThrow(
      'No tracker',
    );
    expect(calls.at(-1)?.path).toBe('auth/logout');
  });

  it('sends no password over plain HTTP to another machine', async () => {
    const { calls, request } = fake({});
    await expect(importLink('http://box.lan:4310', 'x', account, request)).rejects.toThrow('HTTPS');
    expect(calls).toEqual([]);
  });
});
