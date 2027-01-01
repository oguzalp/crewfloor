/** #279: pushing a branch and opening its pull request; local Git, hand-written host replies. */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runnerConfig } from '../apps/runner/src/config';
import { openPullRequest } from '../apps/runner/src/open-pull';
import { pullRequestText, workflowSchema } from '../packages/shared/src';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@a.invalid', ...args])
    .toString()
    .trim();

describe('openPullRequest', () => {
  const temps: string[] = [];
  const state = runnerConfig.state;
  let temp: string, origin: string, work: string;
  beforeEach(() => {
    vi.stubEnv('OPEN_TEST_TOKEN', 'pat-sentinel');
    temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'crewfloor-open-')));
    temps.push(temp);
    runnerConfig.state = path.join(temp, 'state');
    origin = path.join(temp, 'origin.git');
    work = path.join(temp, 'work');
    git(temp, 'init', '-q', '-b', 'main', work);
    git(work, 'commit', '-q', '--allow-empty', '-m', 'one');
    git(temp, 'clone', '-q', '--bare', work, origin);
    git(work, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    git(work, 'checkout', '-q', '-b', 'feature/x');
    git(work, 'commit', '-q', '--allow-empty', '-m', 'two');
  });
  afterAll(() => {
    runnerConfig.state = state;
    vi.unstubAllEnvs();
    for (const t of temps) fs.rmSync(t, { recursive: true, force: true });
  });

  type Reply = (method: string, url: string) => unknown;
  /** A local repository stands in for the server; the address is the real one. */
  const open = async (url: string, connection: object | null, reply: Reply) => {
    const root = url.slice(0, url.length - 'Acme/App.git'.length);
    git(work, 'config', 'remote.origin.url', url);
    git(work, 'config', `url.${temp}/.insteadOf`, root);
    fs.mkdirSync(path.join(temp, 'Acme'), { recursive: true });
    if (!fs.existsSync(path.join(temp, 'Acme/App.git')))
      fs.symlinkSync(origin, path.join(temp, 'Acme/App.git'));
    const calls: { call: string; body: any; headers: any }[] = [];
    const request = (async (to: string, init: RequestInit) => {
      const body = init.body ? JSON.parse(String(init.body)) : null;
      calls.push({ call: `${init.method} ${to}`, body, headers: init.headers });
      return new Response(JSON.stringify(reply(String(init.method), to)), { status: 200 });
    }) as unknown as typeof fetch;
    const command = { worktree: work, connection: connection as any, title: 'Fix', body: 'Text' };
    const result = await openPullRequest(command, { request, protocols: 'file' }).then(
      (text) => ({ text, error: '' }),
      (e: Error) => ({ text: '', error: e.message }),
    );
    return { ...result, calls };
  };
  const token = (kind: string, baseUrl: string | null = null) => ({
    name: 'Work',
    kind,
    credentialRef: 'OPEN_TEST_TOKEN',
    baseUrl,
  });
  const HUB = 'https://github.com/Acme/App.git';
  const hub =
    (existing: number[] = []): Reply =>
    (method, url) =>
      method === 'POST'
        ? { number: 7 }
        : url.includes('/pulls?')
          ? existing.map((number) => ({ number }))
          : { default_branch: 'main' };

  it('GitHub: pushes the branch, opens once, and only pushes the next time', async () => {
    const first = await open(HUB, token('github_token'), hub());
    expect(first.error).toBe('');
    expect(first.text).toBe(
      'Opened a pull request from feature/x into main: https://github.com/Acme/App/pull/7',
    );
    expect(first.calls.map((c) => c.call)).toEqual([
      'GET https://api.github.com/repos/Acme/App',
      'GET https://api.github.com/repos/Acme/App/pulls?state=open&head=Acme%3Afeature%2Fx',
      'POST https://api.github.com/repos/Acme/App/pulls',
    ]);
    expect(first.calls[2]!.body).toEqual({
      title: 'Fix',
      body: 'Text',
      head: 'feature/x',
      base: 'main',
    });
    expect(git(origin, 'rev-parse', 'feature/x')).toBe(git(work, 'rev-parse', 'HEAD'));

    git(work, 'commit', '-q', '--allow-empty', '-m', 'three');
    const second = await open(HUB, token('github_token'), hub([7]));
    expect(second.text).toContain('Pushed feature/x to the open pull request');
    expect(second.calls.some((c) => c.call.startsWith('POST'))).toBe(false);
    expect(git(origin, 'rev-parse', 'feature/x')).toBe(git(work, 'rev-parse', 'HEAD'));
  });

  it('GitLab: a self-managed server; a merge request of a fork does not count', async () => {
    const base = 'https://git.acme.io';
    const api = `${base}/api/v4/projects/Acme%2FApp`;
    const reply: Reply = (method, url) => {
      if (method === 'POST') return { iid: 4, source_project_id: 1, target_project_id: 1 };
      if (url === api) return { default_branch: 'main' };
      return [{ iid: 3, source_project_id: 2, target_project_id: 1 }];
    };
    const done = await open(`${base}/Acme/App.git`, token('gitlab_token', base), reply);
    expect(done.error).toBe('');
    expect(done.text).toContain(`${base}/Acme/App/-/merge_requests/4`);
    expect(done.calls.at(-1)).toMatchObject({
      call: `POST ${api}/merge_requests`,
      body: {
        source_branch: 'feature/x',
        target_branch: 'main',
        title: 'Fix',
        description: 'Text',
      },
    });
  });

  it('Bitbucket: the same, in its own words', async () => {
    const api = 'https://api.bitbucket.org/2.0/repositories/Acme/App';
    const reply: Reply = (method, url) => {
      if (method === 'POST') return { id: 5 };
      if (url === api) return { mainbranch: { name: 'main' } };
      return { values: [{ id: 2, source: { repository: { full_name: 'fork/app' } } }] };
    };
    const url = 'https://bitbucket.org/Acme/App.git';
    const done = await open(url, token('bitbucket_token'), reply);
    expect(done.error).toBe('');
    expect(done.text).toContain('https://bitbucket.org/Acme/App/pull-requests/5');
    expect(done.calls.at(-1)).toMatchObject({
      call: `POST ${api}/pullrequests`,
      body: {
        title: 'Fix',
        description: 'Text',
        source: { branch: { name: 'feature/x' } },
        destination: { branch: { name: 'main' } },
      },
    });
  });

  it("uses a connection only on its own server, else the machine's sign-in", async () => {
    vi.stubEnv('GITHUB_TOKEN', 'host-token');
    const done = await open(HUB, token('gitlab_token', 'https://git.acme.io'), hub());
    expect(done.error).toBe('');
    expect(JSON.stringify(done.calls)).toContain('host-token');
    expect(JSON.stringify(done.calls)).not.toContain('pat-sentinel');
    const other = await open(
      'https://gitlab.com/Acme/App.git',
      token('gitlab_token', 'https://git.acme.io'),
      hub(),
    );
    expect(other.error).toContain('connection Work is for https://git.acme.io');
    expect(other.calls).toEqual([]);
  });

  it('refuses the default branch, a branch without commits, no branch and no origin', async () => {
    const attempt = () => open(HUB, token('github_token'), hub());
    fs.writeFileSync(path.join(work, 'new.txt'), 'x');
    git(work, 'reset', '-q', '--soft', 'main');
    expect((await attempt()).error).toBe(
      'The branch feature/x has no commit that is not in main yet. Not committed, so not in the pull request: new.txt.',
    );
    git(work, 'checkout', '-q', 'main');
    expect((await attempt()).error).toContain('the default branch itself');
    git(work, 'checkout', '-q', '--detach');
    expect((await attempt()).error).toContain('on no branch');
    git(work, 'config', '--unset', 'remote.origin.url');
    const none = await openPullRequest({ worktree: work, connection: null, title: 'F', body: '' })
      .then(() => '')
      .catch((e: Error) => e.message);
    expect(none).toContain('no Git remote');
  });

  it('never forces, runs no hook of the folder and names what was not committed', async () => {
    const hook = path.join(work, '.git/hooks/pre-push');
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, `#!/bin/sh\ntouch ${temp}/hooked\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(work, 'left.txt'), 'x');
    const done = await open(HUB, token('github_token'), hub());
    expect(done.text).toContain('Not committed, so not in the pull request: left.txt.');
    expect(fs.existsSync(path.join(temp, 'hooked'))).toBe(false);

    const pushed = git(origin, 'rev-parse', 'feature/x');
    git(work, 'commit', '-q', '--amend', '--allow-empty', '-m', 'rewritten');
    const refused = await open(HUB, token('github_token'), hub([7]));
    expect(refused.error).toContain('Could not push feature/x to GitHub. The branch has commits');
    expect(git(origin, 'rev-parse', 'feature/x')).toBe(pushed);
  });
});

describe('pull request text and step rules', () => {
  it('keeps the limits of the hosts and notifies nobody', () => {
    const text = pullRequestText({ title: 'A\n b ', url: 'https://t.io/1' }, 'Ask @team\n/merge');
    expect(text.title).toBe('A b');
    expect(text.body).toBe(
      'Ask @\u200bteam\n\u200b/merge\n\nTask: https://t.io/1\n\n_Opened by Crewfloor_',
    );
    const long = pullRequestText({ title: 't'.repeat(900), url: null }, 'x'.repeat(90_000));
    expect(long.title).toHaveLength(200);
    expect(long.body.length).toBeLessThanOrEqual(20_000);
    expect(long.body).toContain('_Opened by Crewfloor_');
  });

  it('a step that opens the pull request needs no prompt and only completes', () => {
    const parse = (extra: object) =>
      workflowSchema.safeParse({
        name: 'W',
        projectId: '00000000-0000-4000-8000-000000000001',
        steps: [
          {
            name: 'Open',
            targetKind: 'open_pr',
            target: 'open',
            promptTemplate: '',
            transition: { on_complete: { end: true } },
            ...extra,
          },
        ],
      }).success;
    expect(parse({})).toBe(true);
    expect(parse({ approvalBefore: true })).toBe(false);
    const on_outcome = { success: { end: true }, failed: { end: true } };
    expect(parse({ transition: { on_outcome } })).toBe(false);
  });
});
