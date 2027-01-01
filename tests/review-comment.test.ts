/** #276: review results on a pull or merge request; hand-written host replies, no live calls. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  commentCommandSchema,
  hostSafeText,
  isReviewStep,
  mergeProblem,
  REVIEW_COMMENT_MAX,
  reviewCommentBody,
  transitionSchema,
  type ProjectRemote,
} from '../packages/shared/src/index';
import { postComment } from '../apps/runner/src/code-host/merge-gate';

const Z = '\u200b';
let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'review-comment-'));
  execFileSync('git', ['init', '-q', dir]);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('postComment', () => {
  const post = async (origin: string, target: object, status = 201) => {
    execFileSync('git', ['-C', dir, 'config', 'remote.origin.url', origin]);
    const calls: { url: string; body: unknown }[] = [];
    const request = (async (url: string, init: RequestInit) => {
      calls.push({ url: `${init.method} ${url}`, body: JSON.parse(String(init.body)) });
      return new Response('{}', { status });
    }) as unknown as typeof fetch;
    const command = commentCommandSchema.parse({
      runId: '00000000-0000-4000-8000-000000000001',
      number: 7,
      worktree: dir,
      checkRemote: true,
      connection: null,
      body: 'Looks good',
      ...target,
    });
    const error = await postComment(command, async () => 'token', request).then(
      () => null,
      (e: Error) => e.message,
    );
    return { calls, error };
  };
  const github = { host: 'github', owner: 'acme', repo: 'app' };

  it('uses the comment call of each host, self-managed GitLab included', async () => {
    expect((await post('git@github.com:acme/app.git', github)).calls).toEqual([
      {
        url: 'POST https://api.github.com/repos/acme/app/issues/7/comments',
        body: { body: 'Looks good' },
      },
    ]);
    const base = 'https://git.acme.io';
    const connection = { name: 'GL', credentialRef: 'GITLAB_TOKEN', baseUrl: base };
    const gitlab = { host: 'gitlab', owner: 'grp/sub', repo: 'app', baseUrl: base, connection };
    expect((await post('git@git.acme.io:grp/sub/app.git', gitlab)).calls).toEqual([
      {
        url: `POST ${base}/api/v4/projects/grp%2Fsub%2Fapp/merge_requests/7/notes`,
        body: { body: 'Looks good' },
      },
    ]);
    const bitbucket = { host: 'bitbucket', owner: 'acme', repo: 'app' };
    expect((await post('git@bitbucket.org:acme/app.git', bitbucket)).calls).toEqual([
      {
        url: 'POST https://api.bitbucket.org/2.0/repositories/acme/app/pullrequests/7/comments',
        body: { content: { raw: 'Looks good' } },
      },
    ]);
  });

  it("never comments outside the project's origin, and says why a host refused", async () => {
    const other = await post('git@github.com:acme/other.git', github);
    expect(other.calls).toEqual([]);
    expect(other.error).toContain("this project's origin is acme/other");
    const refused = await post('git@github.com:acme/app.git', github, 403);
    expect(refused.error).toContain('403');
  });
});

describe('isReviewStep', () => {
  const step = (name: string, transition: object, targetKind = 'role') => ({
    name,
    targetKind,
    transition: transitionSchema.parse(transition),
  });
  const steps = [
    step('Develop', {
      on_outcome: { success: { step: 'QA' }, failed: { escalate: true } },
    }),
    step('QA', { on_outcome: { success: { step: 'Review' }, failed: { back: 'Develop' } } }),
    step('Review', { on_verdict: { pass: { step: 'Docs?' }, fail: { end: true } } }),
    step(
      'Docs?',
      { on_label: { label: 'docs', yes: { step: 'Merge' }, no: { end: true } } },
      'branch',
    ),
    step('Merge', { on_complete: { end: true } }, 'merge_gate'),
  ];
  it('is a step that sends work back or leads to the merge, not one that does the work', () => {
    const found = steps.filter((x) => isReviewStep(steps, x.name)).map((x) => x.name);
    expect(found).toEqual(['QA', 'Review']);
  });
});

describe('comment text', () => {
  it('notifies nobody and runs no command, and leaves code alone', () => {
    expect(hostSafeText('Ask @octocat, see `@IsTest` and a@b.io')).toBe(
      `Ask @${Z}octocat, see \`@IsTest\` and a@b.io`,
    );
    expect(hostSafeText('```apex\n@IsTest\n```\n@team')).toBe(
      `\`\`\`apex\n@IsTest\n\`\`\`\n@${Z}team`,
    );
    expect(hostSafeText('ok\n/merge\n  /approve\n```\n/close\n```\nsrc/app // note')).toBe(
      `ok\n${Z}/merge\n  ${Z}/approve\n\`\`\`\n${Z}/close\n\`\`\`\nsrc/app // note`,
    );
  });

  it('leads with the verdict, names each reviewer and stays within every host limit', () => {
    const body = reviewCommentBody('Review', 'failed', [
      { by: 'Security · Ada', text: 'One issue' },
      { by: null, text: 'Fine' },
    ]);
    expect(body).toBe(
      '### Review: needs work\n\n**Security · Ada**\n\nOne issue\n\nFine\n\n_Posted by Crewfloor_',
    );
    const long = reviewCommentBody('Review', 'success', [{ by: null, text: '@a '.repeat(20_000) }]);
    expect(long.length).toBeLessThanOrEqual(REVIEW_COMMENT_MAX);
    expect(long).toContain('shortened');
  });
});

describe('mergeProblem', () => {
  const remote = (x: Partial<ProjectRemote> = {}): ProjectRemote => ({
    projectId: '00000000-0000-4000-8000-000000000001',
    server: 'github.com',
    host: 'github',
    path: 'acme/app',
    hostToken: false,
    ...x,
  });
  const gitlab = (baseUrl: string | null) => ({ kind: 'gitlab_token', baseUrl });
  it('claims nothing before the runner looked, and names a missing remote', () => {
    expect(mergeProblem(undefined, null)).toBeNull();
    expect(mergeProblem(remote({ server: null, host: null }), null)).toContain('no Git remote');
  });
  it('wants a token for the host of origin: from the connection, the source or the runner', () => {
    expect(mergeProblem(remote(), null)).toContain('no GitHub token');
    expect(mergeProblem(remote(), gitlab(null))).toContain('no GitHub token');
    expect(mergeProblem(remote({ hostToken: true }), null)).toBeNull();
    expect(mergeProblem(remote(), { kind: 'github_app', baseUrl: null })).toBeNull();
    expect(mergeProblem(remote(), null, ['acme/app'])).toBeNull();
  });
  it('matches a GitLab connection with the server of origin', () => {
    const com = remote({ server: 'gitlab.com', host: 'gitlab', hostToken: true });
    expect(mergeProblem(com, null)).toBeNull();
    expect(mergeProblem(com, gitlab('https://git.acme.io'))).toContain('no GitLab token');
    const own = remote({ server: 'git.acme.io', host: null, path: null });
    expect(mergeProblem(own, gitlab('https://git.acme.io/gitlab'))).toBeNull();
    expect(mergeProblem(own, gitlab(null))).toContain('git.acme.io');
  });
});
