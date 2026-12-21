/**
 * #74: code host link and remote parsing, the merge command's `host` default, and the runner's
 * refusal for hosts without an adapter yet. No network calls.
 */
import { describe, expect, it } from 'vitest';
import {
  CHANGE_REQUEST_URL_PATTERN,
  changeRequestUrl,
  gitlabBase,
  mergeCommandSchema,
  parseChangeRequestUrl,
  remoteRepo,
  revertCheckCommandSchema,
  revertReportSchema,
} from '../packages/shared/src/index';
import { findRevert, mergePullRequest } from '../apps/runner/src/code-host/merge-gate';

const RUN = '00000000-0000-4000-8000-000000000001';
const base = {
  runId: RUN,
  owner: 'o',
  repo: 'r',
  number: 7,
  method: 'squash',
  connection: null,
  worktree: null,
  trustHead: true,
};

describe('parseChangeRequestUrl', () => {
  it.each([
    ['https://github.com/acme/sf-app/pull/12', { host: 'github', owner: 'acme', repo: 'sf-app' }],
    [
      'https://gitlab.com/acme/platform/sf.app/-/merge_requests/12',
      { host: 'gitlab', owner: 'acme/platform', repo: 'sf.app', baseUrl: 'https://gitlab.com' },
    ],
    [
      'https://gitlab.com/acme/app/-/merge_requests/12',
      { host: 'gitlab', owner: 'acme', repo: 'app', baseUrl: 'https://gitlab.com' },
    ],
    [
      'https://bitbucket.org/acme/app/pull-requests/12',
      { host: 'bitbucket', owner: 'acme', repo: 'app' },
    ],
  ])('parses %s', (url, want) => {
    expect(parseChangeRequestUrl(url)).toEqual({ ...want, number: 12 });
    const base = 'baseUrl' in want ? want.baseUrl : undefined;
    expect(changeRequestUrl(want.host as never, want.owner, want.repo, 12, base)).toBe(url);
  });

  it.each([
    'https://github.com/acme/app/issues/12',
    'https://github.com/acme/app/compare/main...x',
    'https://gitlab.com/acme/app/pull/12',
    'https://gitlab.com/acme/app/-/issues/12',
    'https://bitbucket.org/acme/app/pull/12',
    'https://example.com/acme/app/pull/12',
    '',
  ])('returns null for %s', (url) => expect(parseChangeRequestUrl(url)).toBeNull());

  it('finds every host in free text with the shared pattern', () => {
    const text =
      'see https://github.com/a/b/pull/1, then https://gitlab.com/g/s/p/-/merge_requests/2 and https://bitbucket.org/w/r/pull-requests/3/diff';
    const found = [...text.matchAll(new RegExp(CHANGE_REQUEST_URL_PATTERN, 'gi'))].map((m) => m[0]);
    expect(found).toEqual([
      'https://github.com/a/b/pull/1',
      'https://gitlab.com/g/s/p/-/merge_requests/2',
      'https://bitbucket.org/w/r/pull-requests/3',
    ]);
  });
});

describe('self-managed GitLab (#75)', () => {
  const bases = ['https://git.acme.io/', 'https://acme.io/gitlab'];

  it('parses links only on known GitLab servers', () => {
    expect(parseChangeRequestUrl('https://git.acme.io/a/b/c/-/merge_requests/4', bases)).toEqual({
      host: 'gitlab',
      owner: 'a/b',
      repo: 'c',
      number: 4,
      baseUrl: 'https://git.acme.io',
    });
    expect(parseChangeRequestUrl('https://acme.io/gitlab/a/c/-/merge_requests/4', bases)).toEqual({
      host: 'gitlab',
      owner: 'a',
      repo: 'c',
      number: 4,
      baseUrl: 'https://acme.io/gitlab',
    });
    expect(parseChangeRequestUrl('https://git.acme.io/a/c/-/merge_requests/4')).toBeNull();
    expect(parseChangeRequestUrl('https://evil.example/a/c/-/merge_requests/4', bases)).toBeNull();
    const text = 'Opened https://git.acme.io/a/b/c/-/merge_requests/4.';
    expect(text.match(new RegExp(CHANGE_REQUEST_URL_PATTERN, 'i'))?.[0]).toBe(
      'https://git.acme.io/a/b/c/-/merge_requests/4',
    );
  });

  it('reads self-managed remotes, https with a root path and ssh', () => {
    const want = { host: 'gitlab', path: 'a/c', baseUrl: 'https://acme.io/gitlab' };
    expect(remoteRepo('https://acme.io/gitlab/A/c.git', bases)).toEqual(want);
    expect(remoteRepo('git@git.acme.io:a/b/c.git', bases)).toEqual({
      host: 'gitlab',
      path: 'a/b/c',
      baseUrl: 'https://git.acme.io',
    });
    expect(remoteRepo('git@git.acme.io:a/c.git')).toBeNull();
  });

  it('normalises connection base URLs and refuses non-https ones', () => {
    expect(gitlabBase('')).toBe('https://gitlab.com');
    expect(gitlabBase('https://Git.Acme.io/')).toBe('https://git.acme.io');
    expect(gitlabBase('http://git.acme.io')).toBeNull();
    expect(gitlabBase('https://u:p@git.acme.io')).toBeNull();
    expect(gitlabBase('not a url')).toBeNull();
  });
});

describe('remoteRepo', () => {
  it.each([
    ['https://github.com/Acme/App.git', 'github', 'acme/app'],
    ['https://github.com/acme/app', 'github', 'acme/app'],
    ['https://x-access-token:t@github.com/acme/app.git', 'github', 'acme/app'],
    ['git@github.com:acme/app.git', 'github', 'acme/app'],
    ['ssh://git@github.com/acme/app.git', 'github', 'acme/app'],
    ['https://gitlab.com/acme/platform/app.git', 'gitlab', 'acme/platform/app'],
    ['git@gitlab.com:acme/app.git', 'gitlab', 'acme/app'],
    ['https://user@bitbucket.org/acme/app.git', 'bitbucket', 'acme/app'],
    ['git@bitbucket.org:acme/app.git', 'bitbucket', 'acme/app'],
  ])('reads %s', (url, host, path) =>
    expect(remoteRepo(url)).toEqual({
      host,
      path,
      ...(host === 'gitlab' ? { baseUrl: 'https://gitlab.com' } : {}),
    }),
  );

  it.each([
    '',
    'https://example.com/acme/app.git',
    'https://github.com/acme/app/extra.git',
    'https://github.com/acme',
  ])('returns null for %s', (url) => expect(remoteRepo(url)).toBeNull());
});

describe('command schemas', () => {
  it('reads a merge command queued before #74 as GitHub', () => {
    expect(mergeCommandSchema.parse(base).host).toBe('github');
    expect(
      revertCheckCommandSchema.parse({
        merges: [{ runId: RUN, owner: 'o', repo: 'r', number: 1, connection: null }],
      }).merges[0]!.host,
    ).toBe('github');
  });

  it('allows GitLab subgroup owners and https revert links only', () => {
    expect(mergeCommandSchema.parse({ ...base, host: 'gitlab', owner: 'a/b/c' }).owner).toBe(
      'a/b/c',
    );
    const report = (revertedBy: string) =>
      revertReportSchema.safeParse({ checked: [{ runId: RUN, revertedBy }] }).success;
    expect(report('https://github.com/o/r/pull/9')).toBe(true);
    expect(report('https://gitlab.com/o/r/-/merge_requests/9')).toBe(true);
    expect(report('https://git.acme.io/o/r/-/merge_requests/9')).toBe(true);
    expect(report('http://git.acme.io/o/r/-/merge_requests/9')).toBe(false);
    expect(report('https://evil.example/x')).toBe(false);
  });
});

describe('hosts without an adapter yet', () => {
  const never = (() => {
    throw new Error('no request expected');
  }) as unknown as typeof fetch;

  it('stops a Bitbucket merge with a clear reason, before any request', async () => {
    const command = mergeCommandSchema.parse({ ...base, host: 'bitbucket' });
    const text = 'Bitbucket pull requests are not supported yet';
    await expect(mergePullRequest(command, 'tok', never)).rejects.toThrow(text);
    await expect(findRevert({ ...command }, 'tok', never)).rejects.toThrow(text);
  });
});
