/**
 * #76: the merge gate and revert check against hand-written Bitbucket Cloud REST 2.0 replies
 * (GET pullrequests/{id}, GET commit/{sha}/statuses, POST pullrequests/{id}/merge and its
 * task-status); no live Bitbucket calls.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CHECKS_PENDING, mergeCommandSchema } from '../packages/shared/src/index';
import { findRevert, mergePullRequest } from '../apps/runner/src/code-host/merge-gate';
import { bitbucketHost } from '../apps/runner/src/code-host/bitbucket';

const TOKEN = 'ATCTT3xFfGN0FAKEtoken0123456789';
const API = 'https://api.bitbucket.org';
const R = '/2.0/repositories/acme/app';
const RUN = '00000000-0000-4000-8000-000000000001';
let dir: string;
let head: string;
let short: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'bitbucket-merge-'));
  const git = (...a: string[]) =>
    execFileSync('git', ['-C', dir, ...a])
      .toString()
      .trim();
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-qm', 'x');
  head = git('rev-parse', 'HEAD');
  short = head.slice(0, 12);
  git('remote', 'add', 'origin', 'git@bitbucket.org:acme/app.git');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const command = (extra = {}) =>
  mergeCommandSchema.parse({
    runId: RUN,
    host: 'bitbucket',
    owner: 'acme',
    repo: 'app',
    number: 7,
    method: 'squash',
    connection: { name: 'Bitbucket', credentialRef: 'BITBUCKET_TOKEN' },
    worktree: dir,
    trustHead: false,
    checkRemote: true,
    ...extra,
  });
const pr = (extra = {}) => ({
  id: 7,
  title: 'Fix login',
  state: 'OPEN',
  source: { commit: { hash: short } },
  merge_commit: null,
  ...extra,
});

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };
/** Each route answers its replies in turn (the last one repeats). */
function fake(routes: Record<string, Reply | Reply[]>) {
  const calls: { key: string; init?: RequestInit; host: string }[] = [];
  const seen: Record<string, number> = {};
  const request = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const key = `${init?.method ?? 'GET'} ${u.pathname}${u.search}`.replace(short, 'HEAD');
    calls.push({ key, init, host: u.host });
    const replies = routes[key];
    if (!replies) throw new Error(`No fixture for ${key}`);
    const list = Array.isArray(replies) ? replies : [replies];
    const reply = list[Math.min((seen[key] = (seen[key] ?? -1) + 1), list.length - 1)]!;
    return new Response(JSON.stringify(reply.body ?? null), {
      status: reply.status ?? 200,
      headers: reply.headers,
    });
  }) as typeof fetch;
  return { request, calls };
}
const PULL = `GET ${R}/pullrequests/7`;
const STATUSES = `GET ${R}/commit/HEAD/statuses?pagelen=100`;
const MERGE = `POST ${R}/pullrequests/7/merge`;
const green = { values: [{ key: 'ci', name: 'Pipeline', state: 'SUCCESSFUL' }] };

describe('Bitbucket merge gate (#76)', () => {
  it('squash-merges the reviewed head (short hash), re-reading the head first', async () => {
    const { request, calls } = fake({
      [PULL]: { body: pr() },
      [STATUSES]: { body: green },
      [MERGE]: { body: pr({ state: 'MERGED', merge_commit: { hash: 'm1' } }) },
    });
    expect(await mergePullRequest(command(), TOKEN, request)).toBe('m1');
    expect(calls.map((c) => c.key)).toEqual([PULL, STATUSES, PULL, MERGE]);
    const post = calls.at(-1)!;
    expect(JSON.parse(String(post.init?.body))).toEqual({
      type: 'pullrequest',
      merge_strategy: 'squash',
    });
    expect(new Headers(post.init?.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(post.init?.redirect).toBe('manual');
    expect(calls.every((c) => c.host === 'api.bitbucket.org')).toBe(true);
  });

  it('refuses when the head moved between the checks and the merge', async () => {
    const moved = pr({ source: { commit: { hash: 'ffffffffffff' } } });
    const { request, calls } = fake({
      [PULL]: [{ body: pr() }, { body: moved }],
      [STATUSES]: { body: green },
    });
    await expect(mergePullRequest(command(), TOKEN, request)).rejects.toThrow(
      /head moved while merging/,
    );
    expect(calls.some((c) => c.key === MERGE)).toBe(false);
  });

  it('maps build statuses: red refuses, running waits, required by name or key', async () => {
    const red = fake({
      [PULL]: { body: pr() },
      [STATUSES]: { body: { values: [{ key: 'e2e', name: null, state: 'STOPPED' }] } },
    });
    await expect(mergePullRequest(command(), TOKEN, red.request)).rejects.toThrow(
      'Required checks are not green: e2e',
    );
    const running = fake({
      [PULL]: { body: pr() },
      [STATUSES]: { body: { values: [{ key: 'ci', name: 'Pipeline', state: 'INPROGRESS' }] } },
    });
    await expect(
      mergePullRequest(
        command({ waitForChecks: true, requiredChecks: ['ci', 'lint'] }),
        TOKEN,
        running.request,
      ),
    ).rejects.toThrow(`${CHECKS_PENDING}Pipeline, lint (not started)`);
  });

  it('refuses a short head that is not the reviewed commit, a declined PR, and rebase', async () => {
    const other = fake({ [PULL]: { body: pr({ source: { commit: { hash: 'abcdef012345' } } }) } });
    await expect(mergePullRequest(command(), TOKEN, other.request)).rejects.toThrow(
      /is not the reviewed commit/,
    );
    const declined = fake({ [PULL]: { body: pr({ state: 'DECLINED' }) } });
    await expect(mergePullRequest(command(), TOKEN, declined.request)).rejects.toThrow(
      /closed without a merge/,
    );
    const none = fake({});
    await expect(
      mergePullRequest(command({ method: 'rebase' }), TOKEN, none.request),
    ).rejects.toThrow(/Bitbucket cannot rebase/);
    expect(none.calls).toEqual([]);
  });

  it('is a success when already merged and reports a refused merge in one line', async () => {
    const merged = fake({
      [PULL]: { body: pr({ state: 'MERGED', merge_commit: { hash: 'm9' } }) },
    });
    expect(await mergePullRequest(command(), TOKEN, merged.request)).toBe('m9');
    const refused = fake({
      [PULL]: { body: pr() },
      [STATUSES]: { body: green },
      [MERGE]: { status: 400, body: { error: { message: 'You need 1 approval' } } },
    });
    await expect(
      mergePullRequest(command({ method: 'merge' }), TOKEN, refused.request),
    ).rejects.toThrow(
      'Bitbucket cannot merge #7 yet (approvals, conflicts or merge checks): You need 1 approval',
    );
  });
});

describe('Bitbucket long merges (202)', () => {
  const TASK = `${API}${R}/pullrequests/7/merge/task-status/t1`;
  const routes = (statuses: Reply[]) => ({
    [`POST ${R}/pullrequests/7/merge`]: { status: 202, headers: { location: TASK } },
    [`GET ${R}/pullrequests/7/merge/task-status/t1`]: statuses,
  });
  const host = (request: typeof fetch) =>
    bitbucketHost('acme', 'app', TOKEN, request, async () => {});

  it('polls the task status until the merge result', async () => {
    const { request } = fake(
      routes([
        { body: { task_status: 'PENDING' } },
        {
          body: {
            task_status: 'SUCCESS',
            merge_result: pr({ state: 'MERGED', merge_commit: { hash: 'm2' } }),
          },
        },
      ]),
    );
    expect(await host(request).merge(7, 'squash', 'x')).toBe('m2');
  });

  it('gives up with a retry-safe reason while it is still running', async () => {
    const { request, calls } = fake(routes([{ body: { task_status: 'PENDING' } }]));
    await expect(host(request).merge(7, 'squash', 'x')).rejects.toThrow(
      'The merge is still running on Bitbucket; try again in a minute',
    );
    expect(calls).toHaveLength(11);
  });

  it('never polls a status URL outside the API', async () => {
    const { request } = fake({
      [`POST ${R}/pullrequests/7/merge`]: {
        status: 202,
        headers: { location: 'https://evil.example/x' },
      },
    });
    await expect(host(request).merge(7, 'squash', 'x')).rejects.toThrow(/without a status URL/);
  });
});

describe('Bitbucket revert check (#76)', () => {
  const item = {
    runId: RUN,
    host: 'bitbucket' as const,
    owner: 'acme',
    repo: 'app',
    number: 7,
    connection: null,
  };
  const at = '2026-12-01T10:00:00.000000+00:00';
  const LIST = `GET ${R}/pullrequests?state=MERGED&q=${encodeURIComponent(`state="MERGED" AND updated_on > ${at}`)}&sort=updated_on&pagelen=50`;
  const merged = (id: number, title: string, updated_on: string, description = '') =>
    pr({
      id,
      title,
      description,
      state: 'MERGED',
      updated_on,
      links: { html: { href: `https://bitbucket.org/acme/app/pull-requests/${id}` } },
    });

  it('finds the earliest merged revert pull request', async () => {
    const { request } = fake({
      [PULL]: { body: merged(7, 'Fix login', at) },
      [LIST]: {
        body: {
          values: [
            merged(12, 'Revert "Fix login"', '2026-12-03T00:00:00+00:00'),
            merged(9, 'Undo login fix', '2026-12-02T00:00:00+00:00', 'This reverts #7.'),
            merged(8, 'Unrelated', '2026-12-02T00:00:00+00:00', 'See acme/app#77'),
          ],
        },
      },
    });
    expect(await findRevert(item, TOKEN, request)).toBe(
      'https://bitbucket.org/acme/app/pull-requests/9',
    );
  });

  it('is null for an open pull request without asking for the list', async () => {
    const { request, calls } = fake({ [PULL]: { body: pr() } });
    expect(await findRevert(item, TOKEN, request)).toBeNull();
    expect(calls).toHaveLength(1);
  });
});
