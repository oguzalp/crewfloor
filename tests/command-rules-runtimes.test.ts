import { describe, expect, it } from 'vitest';
import { opencodePermission } from '../apps/runner/src/acp-profiles';
import { codexApprovalPolicy } from '../apps/runner/src/codex';
import { preToolUse } from '../apps/runner/src/claude-hooks';
import {
  ACP_PERMISSION,
  commandRuleDecision,
  decide,
  defaultPermissions,
  requestCommand,
  type AdapterContext,
} from '../packages/shared/src/index';

const rules = { allow: ['npm test:*', 'git status'], deny: ['sf:*', 'rm -rf /'] };
const allowBash = { ...defaultPermissions, bash: 'allow' as const };
const claude = (command: string) => ({ toolName: 'Bash', input: { command } });
const codex = (command: string) => ({ method: 'item/commandExecution/requestApproval', command });
const acp = (command: string) => ({ method: ACP_PERMISSION, kind: 'execute', input: { command } });

describe('command rules for every runtime (#120)', () => {
  it('matches prefix rules by words and other rules exactly', () => {
    expect(commandRuleDecision('npm test -- --watch', rules)).toEqual({
      decision: 'allow',
      rule: 'npm test:*',
    });
    expect(commandRuleDecision('npm testing', rules)).toBeNull();
    expect(commandRuleDecision('git status', rules)?.decision).toBe('allow');
    expect(commandRuleDecision('git status -s', rules)).toBeNull();
    expect(commandRuleDecision('sf org list', rules)).toEqual({ decision: 'deny', rule: 'sf:*' });
  });

  it('needs every part of a compound command to be allowed; any never part denies', () => {
    expect(commandRuleDecision('npm test && git status', rules)?.decision).toBe('allow');
    expect(commandRuleDecision('npm test && curl x', rules)).toBeNull();
    expect(commandRuleDecision('npm test; sf deploy', rules)?.decision).toBe('deny');
    expect(commandRuleDecision('ls', { allow: [], deny: [] })).toBeNull();
  });

  it('decides the same way for Claude, Codex and ACP requests', () => {
    for (const make of [claude, codex, acp]) {
      expect(decide(defaultPermissions, make('npm test'), rules).decision).toBe('allow');
      expect(decide(allowBash, make('sf org list'), rules)).toMatchObject({
        decision: 'deny',
        reason: expect.stringContaining('sf:*'),
      });
      expect(decide(defaultPermissions, make('ls'), rules).decision).toBe('ask');
      expect(requestCommand(make('ls'))).toBe('ls');
    }
  });

  it('keeps guards, push and Block above the rules', () => {
    const pushRules = { allow: ['git push:*'], deny: [] };
    expect(decide(allowBash, claude('git push origin main'), pushRules).decision).toBe('deny');
    expect(decide(allowBash, claude('git push origin feature'), pushRules).decision).toBe('deny');
    const blocked = { ...defaultPermissions, bash: 'deny' as const };
    expect(decide(blocked, claude('npm test'), rules).decision).toBe('deny');
  });

  it('starts Codex untrusted unless Run commands is Allow with no rules', () => {
    expect(codexApprovalPolicy({})).toBe('on-request');
    expect(codexApprovalPolicy({ permissions: defaultPermissions })).toBe('untrusted');
    expect(codexApprovalPolicy({ permissions: allowBash })).toBe('on-request');
    expect(codexApprovalPolicy({ permissions: allowBash, commandRules: rules })).toBe('untrusted');
  });

  it('writes never rules into OpenCode shell patterns, after the default', () => {
    const p = opencodePermission(defaultPermissions, rules);
    expect(p.bash).toEqual({ '*': 'ask', 'sf *': 'deny', 'rm -rf /': 'deny' });
    expect(Object.keys(p.bash as object)[0]).toBe('*');
    expect(opencodePermission({ ...defaultPermissions, bash: 'deny' }, rules).bash).toBe('deny');
    expect(opencodePermission(defaultPermissions, { allow: ['ls'], deny: [] }).bash).toBe('ask');
  });

  it('lets the Claude hook refuse a never rule even when project settings would allow it', async () => {
    const events: string[] = [];
    const context = {
      signal: new AbortController().signal,
      approve: async () => true,
      emit: async (_t: string, d: any) => void events.push(d.message),
    } as unknown as AdapterContext;
    const result: any = await preToolUse({ permissions: allowBash, commandRules: rules }, context, {
      tool_name: 'Bash',
      tool_input: { command: 'sf org list' },
    });
    expect(JSON.stringify(result)).toContain('deny');
    expect(events[0]).toContain('sf:*');
  });
});
