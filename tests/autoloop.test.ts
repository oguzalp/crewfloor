import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script without type declarations
import { decideForBranch, parseDependsOn } from '../scripts/autoloop/next-issue.mjs';

describe('autoloop issue picker', () => {
  it('reads the Depends on section of an issue body', () => {
    const body = '## Why\n\nsee #1\n\n## Depends on\n\n#31, #41, #6\n\n## Scope\n\n#99';
    expect(parseDependsOn(body)).toEqual([31, 41, 6]);
  });

  it('treats a missing section as no dependencies', () => {
    expect(parseDependsOn('## Why\n\nno deps')).toEqual([]);
    expect(parseDependsOn(undefined)).toEqual([]);
  });
});

describe('autoloop resume of a checked-out issue branch', () => {
  const issue = (over: Record<string, unknown> = {}) => ({
    state: 'open',
    title: '3D office on live data',
    labels: [] as { name: string }[],
    ...over,
  });

  it('continues the issue on the branch an earlier run left behind', () => {
    expect(decideForBranch('43-3d-office-live', issue(), [])).toEqual({
      action: 'work',
      issue: {
        number: 43,
        title: '3D office on live data',
        branch: '43-3d-office-live',
        resume: true,
        local: true,
        needsScoping: false,
      },
    });
  });

  it('leaves branches that are not issue branches to normal picking', () => {
    expect(decideForBranch('feature-x', issue(), [])).toEqual({ action: 'none' });
  });

  it('stops for closed, blocked or already reviewed issues instead of touching the work', () => {
    expect(decideForBranch('43-x', issue({ state: 'closed' }), []).action).toBe('stop');
    expect(decideForBranch('43-x', issue({ labels: [{ name: 'blocked' }] }), []).action).toBe(
      'stop',
    );
    expect(decideForBranch('43-x', issue(), [{ number: 130, head: { ref: '43-x' } }]).action).toBe(
      'stop',
    );
    expect(decideForBranch('43-x', null, []).action).toBe('stop');
  });
});

describe('autoloop guard hook', () => {
  // The guard reads the checked-out branch, so it runs in a repository of its own.
  let repo: string;
  const checkout = (branch: string) =>
    execFileSync('git', ['symbolic-ref', 'HEAD', `refs/heads/${branch}`], { cwd: repo });
  const guard = (tool_name: string, tool_input: Record<string, string>) =>
    spawnSync(process.execPath, [resolve('scripts/autoloop/guard.mjs')], {
      cwd: repo,
      input: JSON.stringify({ tool_name, tool_input }),
      encoding: 'utf8',
    }).status;

  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), 'autoloop-guard-'));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    checkout('31-main-menu');
  });
  afterAll(() => rmSync(repo, { recursive: true, force: true }));

  it.each([
    'git push origin main',
    'git push origin HEAD:main',
    'git push --force origin 31-x',
    'gh pr merge 80 --squash',
    'docker compose down -v',
    'pnpm test:live',
    'git commit --no-verify -m x',
  ])('blocks %s', (command) => {
    expect(guard('Bash', { command })).toBe(2);
  });

  it.each([
    'git push -u origin 31-main-menu',
    'git push --force-with-lease origin 31-x',
    'docker compose down',
    'pnpm test:e2e',
  ])('allows %s', (command) => {
    expect(guard('Bash', { command })).toBe(0);
  });

  it('blocks any push while main is checked out', () => {
    checkout('main');
    try {
      expect(guard('Bash', { command: 'git push' })).toBe(2);
      expect(guard('Bash', { command: 'git push -u origin 31-main-menu' })).toBe(2);
    } finally {
      checkout('31-main-menu');
    }
  });

  it('protects its own files from edits', () => {
    expect(guard('Edit', { file_path: '/repo/scripts/autoloop/guard.mjs' })).toBe(2);
    expect(guard('Write', { file_path: '/repo/.review/autoloop/result-31.json' })).toBe(0);
  });
});
