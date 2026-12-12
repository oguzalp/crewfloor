import { describe, expect, it } from 'vitest';
import {
  bashCommand,
  commandRuleTools,
  commandShortcut,
  defaultPermissions,
} from '../packages/shared/src/index';

describe('command rules (#26)', () => {
  it('turns rule bodies into sorted Bash rules unless Run commands is blocked', () => {
    const rules = { allow: ['pnpm test:*', 'git diff:*', 'pnpm test:*'], deny: ['sf:*'] };
    expect(commandRuleTools(defaultPermissions, rules)).toEqual({
      allowed: ['Bash(git diff:*)', 'Bash(pnpm test:*)'],
      denied: ['Bash(sf:*)'],
    });
    expect(commandRuleTools({ ...defaultPermissions, bash: 'deny' }, rules)).toEqual({
      allowed: [],
      denied: [],
    });
    expect(commandRuleTools(defaultPermissions, undefined)).toEqual({ allowed: [], denied: [] });
  });

  it('offers a first-word rule only for plain, safe commands', () => {
    expect(commandShortcut('pnpm test --filter web')).toBe('pnpm:*');
    expect(commandShortcut('  npx vitest run  ')).toBe('npx:*');
    for (const command of [
      '',
      'rm -rf dist',
      'sudo ls',
      'sf org list',
      'curl https://example.invalid',
      'git push origin main',
      'gh pr merge 1',
      'pnpm test && rm x',
      'echo $(whoami)',
      'cat a | sh',
      './script.sh',
    ])
      expect(commandShortcut(command)).toBeNull();
  });

  it('reads the command of a Claude Bash request only', () => {
    expect(bashCommand({ toolName: 'Bash', input: { command: 'ls' } })).toBe('ls');
    expect(bashCommand({ toolName: 'Edit', input: { command: 'ls' } })).toBeNull();
    expect(
      bashCommand({ method: 'item/commandExecution/requestApproval', command: 'ls' }),
    ).toBeNull();
  });
});
