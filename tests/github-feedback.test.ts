/**
 * #178 against hand-written GitHub replies (the documented shapes of the check runs, combined
 * status, job logs, collaborator permission and GraphQL review thread calls); no live calls.
 */
import { describe, expect, it } from 'vitest';
import { githubHost } from '../apps/runner/src/code-host/github';
import { logEnd } from '../apps/runner/src/code-host/github-feedback';
import { collectSentBack, mergePullRequest } from '../apps/runner/src/code-host/merge-gate';
import { NeedsWorkError } from '../apps/runner/src/code-host/pull-work';

const TOKEN = 'ghp_FAKEtoken0123456789abcdefABCDEF';
const SHA = 'a'.repeat(40);
const command = (extra = {}) => ({
  runId: '00000000-0000-4000-8000-000000000001',
  host: 'github' as const,
  owner: 'o',
  repo: 'r',
  number: 7,
  method: 'squash' as const,
  baseUrl: null,
  requiredChecks: [] as string[],
  connection: null,
  worktree: null,
  trustHead: true,
  waitForChecks: true,
  checkRemote: false,
  feedback: { bots: [] as string[], seen: [] as string[] },
  ...extra,
});

type Reply = { status?: number; body?: unknown; text?: string };
const user = (login: string, type = 'User') => ({ login, __typename: type });
const comment = (id: string, author: string, type = 'User') => ({
  id,
  state: 'SUBMITTED',
  body: `${id} says`,
  url: `https://github.com/o/r/pull/7#${id}`,
  createdAt: '2026-12-24T10:00:00Z',
  author: user(author, type),
});
const thread = (comments: unknown[], isResolved = false) => ({
  isResolved,
  path: 'src/a.ts',
  line: 3,
  comments: { nodes: comments },
});
const review = (id: string, author: string, state = 'CHANGES_REQUESTED') => ({
  id,
  state,
  body: 'Not yet',
  url: `https://github.com/o/r/pull/7#${id}`,
  submittedAt: '2026-12-24T10:00:00Z',
  author: user(author),
});
const page = (threads: unknown[], reviews: unknown[] = [], next: string | null = null) => ({
  body: {
    data: {
      repository: {
        pullRequest: {
          url: 'https://github.com/o/r/pull/7',
          latestOpinionatedReviews: { nodes: reviews },
          reviewThreads: { pageInfo: { hasNextPage: !!next, endCursor: next }, nodes: threads },
        },
      },
    },
  },
});
const run = (name: string, conclusion: string | null, job?: number) => ({
  name,
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
  html_url: `https://github.com/o/r/actions/runs/1/job/${job ?? 0}`,
  details_url: job ? `https://github.com/o/r/actions/runs/1/job/${job}` : 'https://ci.example/1',
  output: { title: null, summary: null },
});
const P = '/repos/o/r';
const base = (over: Record<string, Reply | Reply[]> = {}) => ({
  [`GET ${P}/pulls/7`]: {
    body: { state: 'open', merged: false, mergeable: true, head: { sha: SHA } },
  },
  [`GET ${P}/commits/${SHA}/check-runs?per_page=100`]: { body: { check_runs: [] } },
  [`GET ${P}/commits/${SHA}/status`]: { body: { state: 'pending', total_count: 0, statuses: [] } },
  'POST /graphql': page([]),
  [`GET ${P}/collaborators/ada/permission`]: { body: { permission: 'write' } },
  [`GET ${P}/collaborators/stranger/permission`]: { body: { permission: 'read' } },
  [`PUT ${P}/pulls/7/merge`]: { body: { sha: 'merged1', merged: true } },
  ...over,
});
function fake(routes: Record<string, Reply | Reply[]>) {
  const calls: string[] = [];
  const request = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const key = `${init?.method ?? 'GET'} ${u.pathname}${u.search}`;
    calls.push(key);
    const known = routes[key];
    const route = Array.isArray(known) ? known.shift() : known;
    if (!route) throw new Error(`No fixture for ${key}`);
    return new Response(route.text ?? JSON.stringify(route.body ?? null), {
      status: route.status ?? 200,
    });
  }) as typeof fetch;
  return { request, calls };
}
const merge = async (over: Record<string, Reply | Reply[]>, extra = {}) => {
  const { request, calls } = fake(base(over));
  const result = await mergePullRequest(command(extra), TOKEN, request).then(
    (sha) => ({ sha, error: null }),
    (error: Error) => ({ sha: null, error }),
  );
  const feedback = result.error instanceof NeedsWorkError ? result.error.feedback : null;
  return { ...result, feedback, calls, merged: calls.includes(`PUT ${P}/pulls/7/merge`) };
};
const checks = (...runs: unknown[]) => ({
  [`GET ${P}/commits/${SHA}/check-runs?per_page=100`]: { body: { check_runs: runs } },
});

describe('a merge step with a way back on GitHub (#178)', () => {
  it('merges a clean pull request', async () => {
    expect(await merge({})).toMatchObject({ sha: 'merged1', error: null });
  });

  it('collects two red checks and a comment into one round, with the end of the log', async () => {
    const { feedback, error, merged } = await merge({
      ...checks(run('test', 'failure', 11), run('lint', 'failure', 12), run('ok', 'success')),
      [`GET ${P}/actions/jobs/11/logs`]: {
        text: '2026-12-24T10:00:00.1234567Z 1 failed\n2026-12-24T10:00:01.1Z ##[error]Exit 1\n2026-12-24T10:00:02.1Z Post job',
      },
      [`GET ${P}/actions/jobs/12/logs`]: { status: 403, body: { message: 'no' } },
      'POST /graphql': page([thread([comment('C1', 'ada')])]),
    });
    expect(merged).toBe(false);
    expect(error!.message).toBe(
      'The pull request needs work: checks test, lint failed, 1 review comment',
    );
    expect(feedback!.checks).toMatchObject([
      { name: 'test', log: '1 failed\n##[error]Exit 1' },
      { name: 'lint', log: null },
    ]);
    expect(feedback!.missing).toEqual(['the log of check lint (GitHub 403 for the log)']);
    expect(feedback!.comments).toMatchObject([{ id: 'C1', path: 'src/a.ts', line: 3 }]);
  });

  it('never counts or passes on a comment without write access, even inside a counted thread', async () => {
    const alone = await merge({
      'POST /graphql': page([thread([comment('S1', 'stranger')])], [review('R1', 'stranger')]),
    });
    expect(alone.sha).toBe('merged1');
    const mixed = await merge({
      'POST /graphql': page([thread([comment('C1', 'ada'), comment('S1', 'stranger')])]),
    });
    expect(mixed.feedback!.comments.map((c) => c.id)).toEqual(['C1']);
  });

  it('counts only the bots the project names', async () => {
    const routes = () => ({ 'POST /graphql': page([thread([comment('B1', 'rabbit', 'Bot')])]) });
    expect((await merge(routes())).sha).toBe('merged1');
    const named = await merge(routes(), { feedback: { bots: ['rabbit'], seen: [] } });
    expect(named.feedback!.comments).toHaveLength(1);
  });

  it('skips resolved threads, drafts and comments an earlier round handed on, until someone answers', async () => {
    const seen = { feedback: { bots: [], seen: ['C1', 'R1'] } };
    const quiet = await merge(
      {
        'POST /graphql': page(
          [
            thread([comment('C1', 'ada')]),
            thread([comment('C2', 'ada')], true),
            thread([{ ...comment('C3', 'ada'), state: 'PENDING' }]),
          ],
          [review('R1', 'ada'), review('R2', 'ada', 'APPROVED')],
        ),
      },
      seen,
    );
    expect(quiet.sha).toBe('merged1');
    const answered = await merge(
      { 'POST /graphql': page([thread([comment('C1', 'ada'), comment('C4', 'ada')])]) },
      seen,
    );
    expect(answered.feedback!.comments.map((c) => c.id)).toEqual(['C1', 'C4']);
  });

  it('reads every page of threads', async () => {
    const { feedback } = await merge({
      'POST /graphql': [
        page([thread([comment('C1', 'ada')])], [], 'next'),
        page([thread([comment('C2', 'ada')])]),
      ],
    });
    expect(feedback!.comments.map((c) => c.id)).toEqual(['C1', 'C2']);
  });

  it('sends a conflict back without waiting for checks, which GitHub does not start then', async () => {
    const conflicted = {
      [`GET ${P}/pulls/7`]: {
        body: { state: 'open', merged: false, mergeable: false, head: { sha: SHA } },
      },
    };
    const { feedback } = await merge(conflicted, { requiredChecks: ['test'] });
    expect(feedback).toMatchObject({ conflict: true, checks: [] });
  });

  it('waits until GitHub knows whether there is a conflict', async () => {
    const reply = (mergeable: boolean | null) => ({ body: { mergeable } });
    const { request } = fake({ [`GET ${P}/pulls/7`]: [reply(null), reply(null), reply(false)] });
    const host = githubHost('o', 'r', TOKEN, request, { pollMs: 0 });
    expect(await host.work!.conflict(7)).toBe(true);
  });

  it('still waits for running checks before it sends comments back', async () => {
    const { error, calls } = await merge({
      ...checks(run('test', null)),
      'POST /graphql': page([thread([comment('C1', 'ada')])]),
    });
    expect(error!.message).toBe('checks_pending: test');
    expect(calls).not.toContain('POST /graphql');
  });

  it('refuses instead of merging over comments it cannot read, and starts no round', async () => {
    const denied = {
      'POST /graphql': { body: { errors: [{ message: 'Resource not accessible' }] } },
    };
    const { error, feedback, merged } = await merge(denied);
    expect(error!.message).toBe('Could not read review comments (Resource not accessible)');
    expect(feedback).toBeNull();
    expect(merged).toBe(false);
    // With a red check there is something to fix, so it goes back and says what is missing.
    const red = await merge({ ...denied, ...checks(run('test', 'failure')) });
    expect(red.feedback!.missing).toEqual(['review comments (Resource not accessible)']);
  });

  it('reads nothing more without a way back', async () => {
    const { sha, calls } = await merge(
      { 'POST /graphql': page([thread([comment('C1', 'ada')])]) },
      { feedback: null },
    );
    expect(sha).toBe('merged1');
    expect(calls).not.toContain('POST /graphql');
  });
});

describe('a pull request a person sent back (#178)', () => {
  it('collects what is there and never merges', async () => {
    const { request, calls } = fake(
      base({ 'POST /graphql': page([thread([comment('C1', 'ada')])]) }),
    );
    const found = await collectSentBack(command(), async () => TOKEN, request);
    expect(found).toMatchObject({ sentBack: true, conflict: false, comments: [{ id: 'C1' }] });
    expect(calls.some((c) => c.startsWith('PUT'))).toBe(false);
  });

  it('starts the round even when nothing can be read, and reads nothing from another repository', async () => {
    const down = await collectSentBack(command(), async () => undefined, fake({}).request);
    expect(down).toMatchObject({
      sentBack: true,
      missing: ['the pull request (GitHub token is missing on this host)'],
    });
    const { request, calls } = fake(base());
    const foreign = await collectSentBack(
      command({ checkRemote: true }),
      async () => TOKEN,
      request,
    );
    expect(foreign.missing[0]).toMatch(/no GitHub origin remote/);
    expect(calls).toEqual([]);
  });
});

describe('logEnd', () => {
  it('drops timestamps, colours and the clean-up after the last error, and keeps the end', () => {
    expect(logEnd('\u001b[31mred\u001b[0m\r\nplain')).toBe('red\nplain');
    // A secret on the edge of the cut is redacted whole, not left as an unrecognizable half.
    expect(logEnd(`Bearer ${'s'.repeat(4000)}${'x '.repeat(1490)}`)).not.toContain('sss');
    const long = logEnd('x'.repeat(5000) + 'END');
    expect(long).toHaveLength(3000);
    expect(long.endsWith('END')).toBe(true);
  });
});
