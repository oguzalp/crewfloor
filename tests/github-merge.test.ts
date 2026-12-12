/**
 * Merge step of #49 against hand-written GitHub REST replies (the documented shapes of
 * GET /pulls/{n}, GET /commits/{sha}/check-runs, GET /commits/{sha}/status, PUT /pulls/{n}/merge);
 * no live GitHub calls. The reviewed commit comes from a real temporary Git folder.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  CHECKS_PENDING,
  githubRemote,
  isChecksPending,
  parsePullRequestUrl,
} from '../packages/shared/src/index';
import { findRevert, mergePullRequest } from '../apps/runner/src/github-merge';

const TOKEN = 'ghp_FAKEtoken0123456789abcdefABCDEF';
let dir: string;
let reviewed: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'merge-'));
  const git = (...a: string[]) =>
    execFileSync('git', ['-C', dir, ...a])
      .toString()
      .trim();
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'x');
  reviewed = git('rev-parse', 'HEAD');
  git('remote', 'add', 'origin', 'git@github.com:O/R.git');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const command = (extra = {}) => ({
  runId: '00000000-0000-4000-8000-000000000001',
  owner: 'o',
  repo: 'r',
  number: 7,
  method: 'squash' as const,
  requiredChecks: [] as string[],
  connection: null,
  worktree: dir,
  trustHead: false,
  waitForChecks: false,
  checkRemote: false,
  ...extra,
});
const pull = (head: string, extra = {}) => ({
  state: 'open',
  merged: false,
  head: { sha: head },
  ...extra,
});
const green = {
  'GET /repos/o/r/commits/HEAD/check-runs?per_page=100': {
    body: { check_runs: [{ name: 'ci', status: 'completed', conclusion: 'success' }] },
  },
  'GET /repos/o/r/commits/HEAD/status': { body: { state: 'pending', total_count: 0 } },
};

type Reply = { status?: number; body?: unknown };
/** `HEAD` in a route key stands for the head sha of the test. */
function fake(head: string, routes: Record<string, Reply>) {
  const calls: string[] = [];
  const request = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const key = `${init?.method ?? 'GET'} ${u.pathname}${u.search}`.replace(head, 'HEAD');
    calls.push(key);
    const route = routes[key];
    if (!route) throw new Error(`No fixture for ${key}`);
    return new Response(JSON.stringify(route.body ?? null), { status: route.status ?? 200 });
  }) as typeof fetch;
  return { request, calls };
}

describe('mergePullRequest', () => {
  it('merges the reviewed head with the project method and GitHub sha guard', async () => {
    let sent: unknown;
    const { request, calls } = fake(reviewed, {
      'GET /repos/o/r/pulls/7': { body: pull(reviewed) },
      ...green,
      'PUT /repos/o/r/pulls/7/merge': { body: { sha: 'abc123', merged: true } },
    });
    const wrapped = (async (u: any, init: any) => {
      if (init?.method === 'PUT') sent = JSON.parse(init.body);
      return request(u, init);
    }) as typeof fetch;
    expect(await mergePullRequest(command(), TOKEN, wrapped)).toBe('abc123');
    expect(sent).toEqual({ merge_method: 'squash', sha: reviewed });
    expect(calls.at(-1)).toBe('PUT /repos/o/r/pulls/7/merge');
  });

  it('refuses a head that moved after the review, without calling merge', async () => {
    const moved = 'f'.repeat(40);
    const { request, calls } = fake(moved, { 'GET /repos/o/r/pulls/7': { body: pull(moved) } });
    await expect(mergePullRequest(command(), TOKEN, request)).rejects.toThrow(
      /not the reviewed commit/,
    );
    expect(calls).toEqual(['GET /repos/o/r/pulls/7']);
  });

  it('takes the current head once a person approved', async () => {
    const moved = 'f'.repeat(40);
    const { request } = fake(moved, {
      'GET /repos/o/r/pulls/7': { body: pull(moved) },
      ...green,
      'PUT /repos/o/r/pulls/7/merge': { body: { sha: 'def456', merged: true } },
    });
    expect(await mergePullRequest(command({ trustHead: true }), TOKEN, request)).toBe('def456');
  });

  it('asks when the reviewed commit is unknown', async () => {
    const { request } = fake(reviewed, { 'GET /repos/o/r/pulls/7': { body: pull(reviewed) } });
    await expect(mergePullRequest(command({ worktree: null }), TOKEN, request)).rejects.toThrow(
      /reviewed commit is unknown/,
    );
  });

  it('is a success when the pull request is already merged (retry after a crash)', async () => {
    const { request, calls } = fake(reviewed, {
      'GET /repos/o/r/pulls/7': {
        body: pull(reviewed, { state: 'closed', merged: true, merge_commit_sha: 'abc123' }),
      },
    });
    expect(await mergePullRequest(command(), TOKEN, request)).toBe('abc123');
    expect(calls).toEqual(['GET /repos/o/r/pulls/7']);
  });

  it('refuses a closed pull request and failing checks', async () => {
    const closed = fake(reviewed, {
      'GET /repos/o/r/pulls/7': { body: pull(reviewed, { state: 'closed' }) },
    });
    await expect(mergePullRequest(command(), TOKEN, closed.request)).rejects.toThrow(
      /closed without a merge/,
    );
    const red = fake(reviewed, {
      'GET /repos/o/r/pulls/7': { body: pull(reviewed) },
      'GET /repos/o/r/commits/HEAD/check-runs?per_page=100': {
        body: { check_runs: [{ name: 'ci', status: 'completed', conclusion: 'failure' }] },
      },
      'GET /repos/o/r/commits/HEAD/status': { body: { state: 'pending', total_count: 0 } },
    });
    await expect(mergePullRequest(command(), TOKEN, red.request)).rejects.toThrow(
      /checks are not green: ci/,
    );
  });

  it('requires each named check to have run and succeeded; missing counts as failed', async () => {
    const routes = {
      'GET /repos/o/r/pulls/7': { body: pull(reviewed) },
      ...green,
      'PUT /repos/o/r/pulls/7/merge': { body: { sha: 'abc123', merged: true } },
    };
    const none = fake(reviewed, routes);
    await expect(
      mergePullRequest(command({ requiredChecks: ['ci', 'sf-validate'] }), TOKEN, none.request),
    ).rejects.toThrow('Check sf-validate has not run');
    expect(none.calls.some((c) => c.startsWith('PUT'))).toBe(false);
    const ok = fake(reviewed, routes);
    expect(await mergePullRequest(command({ requiredChecks: ['ci'] }), TOKEN, ok.request)).toBe(
      'abc123',
    );
  });

  it('refuses a required check that ran but did not succeed', async () => {
    const { request } = fake(reviewed, {
      'GET /repos/o/r/pulls/7': { body: pull(reviewed) },
      'GET /repos/o/r/commits/HEAD/check-runs?per_page=100': {
        body: { check_runs: [{ name: 'sf-validate', status: 'in_progress', conclusion: null }] },
      },
      'GET /repos/o/r/commits/HEAD/status': { body: { state: 'pending', total_count: 0 } },
    });
    await expect(
      mergePullRequest(command({ requiredChecks: ['sf-validate'] }), TOKEN, request),
    ).rejects.toThrow(/checks are not green: sf-validate/);
  });

  it('#66: with waitForChecks, running and not-started checks end as checks_pending, without merging', async () => {
    const running = fake(reviewed, {
      'GET /repos/o/r/pulls/7': { body: pull(reviewed) },
      'GET /repos/o/r/commits/HEAD/check-runs?per_page=100': {
        body: { check_runs: [{ name: 'ci', status: 'in_progress', conclusion: null }] },
      },
      'GET /repos/o/r/commits/HEAD/status': { body: { state: 'pending', total_count: 0 } },
    });
    const error = await mergePullRequest(
      command({ waitForChecks: true, requiredChecks: ['sf-validate'] }),
      TOKEN,
      running.request,
    ).catch((e: Error) => e.message);
    expect(error).toBe(`${CHECKS_PENDING}ci, sf-validate (not started)`);
    expect(isChecksPending(error as string)).toBe(true);
    expect(running.calls.some((c) => c.startsWith('PUT'))).toBe(false);
  });

  it('#66: a pending combined status waits; a red check refuses even while others run', async () => {
    const status = fake(reviewed, {
      'GET /repos/o/r/pulls/7': { body: pull(reviewed) },
      ...green,
      'GET /repos/o/r/commits/HEAD/status': { body: { state: 'pending', total_count: 2 } },
    });
    await expect(
      mergePullRequest(command({ waitForChecks: true }), TOKEN, status.request),
    ).rejects.toThrow(`${CHECKS_PENDING}commit status`);
    const red = fake(reviewed, {
      'GET /repos/o/r/pulls/7': { body: pull(reviewed) },
      'GET /repos/o/r/commits/HEAD/check-runs?per_page=100': {
        body: {
          check_runs: [
            { name: 'lint', status: 'completed', conclusion: 'failure' },
            { name: 'ci', status: 'queued', conclusion: null },
          ],
        },
      },
      'GET /repos/o/r/commits/HEAD/status': { body: { state: 'pending', total_count: 0 } },
    });
    const error = await mergePullRequest(
      command({ waitForChecks: true }),
      TOKEN,
      red.request,
    ).catch((e: Error) => e.message);
    expect(error).toMatch(/checks are not green: lint/);
    expect(isChecksPending(error as string)).toBe(false);
  });

  it('reports GitHub 409 (head moved while merging) as a reason to ask', async () => {
    const { request } = fake(reviewed, {
      'GET /repos/o/r/pulls/7': { body: pull(reviewed) },
      ...green,
      'PUT /repos/o/r/pulls/7/merge': {
        status: 409,
        body: { message: 'Head branch was modified.' },
      },
    });
    await expect(mergePullRequest(command(), TOKEN, request)).rejects.toThrow(
      /head moved while merging/,
    );
  });

  it('#69: a pull request found by its link must be in the worktree origin', async () => {
    const routes = {
      'GET /repos/o/r/pulls/7': { body: pull(reviewed) },
      ...green,
      'PUT /repos/o/r/pulls/7/merge': { body: { sha: 'abc123', merged: true } },
    };
    // origin is git@github.com:O/R.git: same repository, other case.
    const ok = fake(reviewed, routes);
    expect(await mergePullRequest(command({ checkRemote: true }), TOKEN, ok.request)).toBe(
      'abc123',
    );
    const other = fake(reviewed, routes);
    await expect(
      mergePullRequest(command({ checkRemote: true, repo: 'elsewhere' }), TOKEN, other.request),
    ).rejects.toThrow("The pull request is in o/elsewhere, but this project's origin is o/r");
    expect(other.calls).toEqual([]);
    const none = fake(reviewed, routes);
    await expect(
      mergePullRequest(command({ checkRemote: true, worktree: null }), TOKEN, none.request),
    ).rejects.toThrow('The project has no GitHub origin remote');
  });

  it('#69: parses pull request links and GitHub remotes', () => {
    expect(parsePullRequestUrl('https://github.com/acme/sf-app/pull/12')).toEqual({
      owner: 'acme',
      repo: 'sf-app',
      number: 12,
    });
    expect(parsePullRequestUrl('https://github.com/acme/app/issues/12')).toBeNull();
    expect(parsePullRequestUrl('https://gitlab.com/acme/app/pull/12')).toBeNull();
    for (const url of [
      'https://github.com/Acme/App.git',
      'https://github.com/acme/app',
      'https://x-access-token:t@github.com/acme/app.git',
      'git@github.com:acme/app.git',
      'ssh://git@github.com/acme/app.git',
    ])
      expect(githubRemote(url)).toBe('acme/app');
    expect(githubRemote('https://gitlab.com/acme/app.git')).toBeNull();
    expect(githubRemote('')).toBeNull();
  });

  it('needs the token on the host', async () => {
    await expect(mergePullRequest(command(), undefined)).rejects.toThrow(/token is missing/);
  });
});

describe('findRevert (#174)', () => {
  const item = { runId: command().runId, owner: 'o', repo: 'r', number: 7, connection: null };
  const TIMELINE = 'GET /repos/o/r/issues/7/timeline?per_page=100';
  /** A cross-referenced timeline event from a pull request (GitHub's issue event shape). */
  const ref = (
    n: number,
    title: string,
    body: string | null,
    mergedAt: string | null,
    repo = 'o/r',
  ) => ({
    event: 'cross-referenced',
    source: {
      type: 'issue',
      issue: {
        number: n,
        title,
        body,
        html_url: `https://github.com/${repo}/pull/${n}`,
        pull_request: {
          url: `https://api.github.com/repos/${repo}/pulls/${n}`,
          merged_at: mergedAt,
        },
      },
    },
  });
  const timeline = (...events: unknown[]) =>
    fake('-', { [TIMELINE]: { body: [{ event: 'labeled' }, { event: 'merged' }, ...events] } })
      .request;

  it('finds a merged Revert-button pull request, earliest merge first', async () => {
    const request = timeline(
      ref(12, 'Revert "Fix login"', 'Reverts o/r#7', '2027-06-05T00:00:00Z'),
      ref(9, 'Undo login fix', 'Reverts #7\n\nBroke prod.', '2027-06-03T00:00:00Z'),
    );
    expect(await findRevert(item, TOKEN, request)).toBe('https://github.com/o/r/pull/9');
  });

  it('ignores open revert pull requests, other repos and plain mentions', async () => {
    const request = timeline(
      ref(12, 'Revert "Fix login"', 'Reverts o/r#7', null),
      ref(3, 'Revert "Fix login"', 'Reverts o/r#7', '2027-06-05T00:00:00Z', 'x/r'),
      ref(14, 'Follow-up to #7', 'See #7 and reverts #70', '2027-06-05T00:00:00Z'),
      {
        event: 'cross-referenced',
        source: {
          type: 'issue',
          issue: { title: 'Revert', html_url: 'https://github.com/o/r/issues/2' },
        },
      },
    );
    expect(await findRevert(item, TOKEN, request)).toBeNull();
  });

  it('needs the token on the host and surfaces GitHub errors', async () => {
    await expect(findRevert(item, undefined)).rejects.toThrow(/token is missing/);
    const { request } = fake('-', { [TIMELINE]: { status: 404, body: { message: 'Not Found' } } });
    await expect(findRevert(item, TOKEN, request)).rejects.toThrow(/GitHub returned 404/);
  });
});
