/**
 * #75: the merge gate and revert check against hand-written GitLab REST v4 replies (the documented
 * shapes of GET/PUT merge_requests, GET repository/commits/:sha/statuses); no live GitLab calls.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CHECKS_PENDING, mergeCommandSchema } from '../packages/shared/src/index';
import { findRevert, mergePullRequest } from '../apps/runner/src/code-host/merge-gate';

const TOKEN = 'glpat-FAKEtoken0123456789';
const BASE = 'https://git.acme.io';
const P = '/api/v4/projects/grp%2Fsub%2Fapp';
let dir: string;
let head: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'gitlab-merge-'));
  const git = (...a: string[]) =>
    execFileSync('git', ['-C', dir, ...a])
      .toString()
      .trim();
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'x');
  head = git('rev-parse', 'HEAD');
  git('remote', 'add', 'origin', 'git@git.acme.io:grp/sub/app.git');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const connection = { name: 'Acme GitLab', credentialRef: 'GITLAB_TOKEN', baseUrl: BASE };
const command = (extra = {}) =>
  mergeCommandSchema.parse({
    runId: '00000000-0000-4000-8000-000000000001',
    host: 'gitlab',
    baseUrl: BASE,
    owner: 'grp/sub',
    repo: 'app',
    number: 7,
    method: 'squash',
    connection,
    worktree: dir,
    trustHead: false,
    checkRemote: true,
    ...extra,
  });
const mr = (extra = {}) => ({
  iid: 7,
  title: 'Fix login',
  state: 'opened',
  sha: head,
  source_branch: 'fix-login',
  merge_commit_sha: null,
  ...extra,
});
const STATUSES = `GET ${P}/repository/commits/HEAD/statuses?per_page=100&ref=fix-login`;

type Reply = { status?: number; body?: unknown };
function fake(routes: Record<string, Reply>) {
  const calls: { key: string; init?: RequestInit; host: string }[] = [];
  const request = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const key = `${init?.method ?? 'GET'} ${u.pathname}${u.search}`.replace(head, 'HEAD');
    calls.push({ key, init, host: u.host });
    const route = routes[key];
    if (!route) throw new Error(`No fixture for ${key}`);
    return new Response(JSON.stringify(route.body ?? null), { status: route.status ?? 200 });
  }) as typeof fetch;
  return { request, calls };
}
const routes = (
  statuses: unknown[],
  merge: Reply = { body: mr({ state: 'merged', squash_commit_sha: 'sq1' }) },
) => ({
  [`GET ${P}/merge_requests/7`]: { body: mr() },
  [STATUSES]: { body: statuses },
  [`PUT ${P}/merge_requests/7/merge`]: merge,
});
const ok = { name: 'test', status: 'success' };

describe('GitLab merge gate (#75)', () => {
  it('squash-merges the reviewed head with the sha guard, token only to the connection host', async () => {
    const { request, calls } = fake(
      routes([ok, { name: 'lint', status: 'failed', allow_failure: true }]),
    );
    expect(await mergePullRequest(command(), TOKEN, request)).toBe('sq1');
    const put = calls.at(-1)!;
    expect(JSON.parse(String(put.init?.body))).toEqual({ sha: head, squash: true });
    expect(calls.every((c) => c.host === 'git.acme.io')).toBe(true);
    expect(new Headers(put.init?.headers).get('PRIVATE-TOKEN')).toBe(TOKEN);
    expect(put.init?.redirect).toBe('manual');
  });

  it('refuses red checks, waits on running ones, and counts missing required checks', async () => {
    const red = fake(routes([ok, { name: 'deploy', status: 'canceled' }]));
    await expect(mergePullRequest(command(), TOKEN, red.request)).rejects.toThrow(
      'Required checks are not green: deploy',
    );
    const running = fake(routes([{ name: 'test', status: 'running' }]));
    await expect(
      mergePullRequest(
        command({ waitForChecks: true, requiredChecks: ['e2e'] }),
        TOKEN,
        running.request,
      ),
    ).rejects.toThrow(`${CHECKS_PENDING}test, e2e (not started)`);
    const missing = fake(routes([ok]));
    await expect(
      mergePullRequest(command({ requiredChecks: ['e2e'] }), TOKEN, missing.request),
    ).rejects.toThrow('Check e2e has not run');
    expect(missing.calls.some((c) => c.key.startsWith('PUT'))).toBe(false);
  });

  it('reports a moved head (409) and a not-mergeable merge request (405) in one line', async () => {
    const moved = fake(
      routes([ok], { status: 409, body: { message: 'SHA does not match HEAD of source branch' } }),
    );
    await expect(mergePullRequest(command(), TOKEN, moved.request)).rejects.toThrow(
      /head moved while merging/,
    );
    const blocked = fake(
      routes([ok], { status: 405, body: { message: '405 Method Not Allowed' } }),
    );
    await expect(mergePullRequest(command(), TOKEN, blocked.request)).rejects.toThrow(
      /GitLab cannot merge !7 yet/,
    );
  });

  it('is a success when already merged, refuses closed, and refuses rebase before any request', async () => {
    const merged = fake({
      [`GET ${P}/merge_requests/7`]: { body: mr({ state: 'merged', merge_commit_sha: 'm1' }) },
    });
    expect(await mergePullRequest(command(), TOKEN, merged.request)).toBe('m1');
    const closed = fake({ [`GET ${P}/merge_requests/7`]: { body: mr({ state: 'closed' }) } });
    await expect(mergePullRequest(command(), TOKEN, closed.request)).rejects.toThrow(
      /closed without a merge/,
    );
    const rebase = fake({});
    await expect(
      mergePullRequest(command({ method: 'rebase' }), TOKEN, rebase.request),
    ).rejects.toThrow(/GitLab cannot rebase/);
    expect(rebase.calls).toEqual([]);
  });

  it('never sends the token to another server than the connection names', async () => {
    const none = fake({});
    const elsewhere = { ...connection, baseUrl: 'https://gitlab.com' };
    await expect(
      mergePullRequest(command({ connection: elsewhere, checkRemote: false }), TOKEN, none.request),
    ).rejects.toThrow(
      'The merge request is on https://git.acme.io, but connection Acme GitLab is for https://gitlab.com',
    );
    await expect(
      mergePullRequest(command({ baseUrl: 'https://gitlab.com' }), TOKEN, none.request),
    ).rejects.toThrow(/origin/);
    expect(none.calls).toEqual([]);
  });
});

describe('GitLab revert check (#75)', () => {
  const item = {
    runId: '00000000-0000-4000-8000-000000000001',
    host: 'gitlab' as const,
    baseUrl: BASE,
    owner: 'grp/sub',
    repo: 'app',
    number: 7,
    connection,
  };
  const LIST = `GET ${P}/merge_requests?state=merged&updated_after=2026-12-01T10%3A00%3A00.000Z&order_by=updated_at&per_page=100`;
  const original = () => ({ body: mr({ state: 'merged', merged_at: '2026-12-01T10:00:00.000Z' }) });
  const other = (iid: number, title: string, merged_at: string | null, description = '') => ({
    ...mr({ iid, title, state: merged_at ? 'merged' : 'opened', merged_at }),
    description,
    web_url: `${BASE}/grp/sub/app/-/merge_requests/${iid}`,
  });

  it('finds the earliest merged Revert merge request', async () => {
    const { request } = fake({
      [`GET ${P}/merge_requests/7`]: original(),
      [LIST]: {
        body: [
          other(12, 'Revert "Fix login"', '2026-12-03T00:00:00.000Z'),
          other(9, 'Undo it', '2026-12-02T00:00:00.000Z', 'This reverts merge request !7'),
          other(8, 'Revert "Something else"', '2026-12-02T00:00:00.000Z'),
          other(7, 'Fix login', '2026-12-01T10:00:00.000Z'),
        ],
      },
    });
    expect(await findRevert(item, TOKEN, request)).toBe(`${BASE}/grp/sub/app/-/merge_requests/9`);
  });

  it('is null when nothing reverted it', async () => {
    const { request } = fake({ [`GET ${P}/merge_requests/7`]: original(), [LIST]: { body: [] } });
    expect(await findRevert(item, TOKEN, request)).toBeNull();
  });
});
