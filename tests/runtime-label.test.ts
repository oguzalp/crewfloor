import { describe, it, expect } from 'vitest';
import { runtimeLabel } from '../apps/web/components/agents/runtimes';

// #29: a Claude agent on a local sign-in runs the Claude Code CLI, not the Agent SDK.
describe('runtimeLabel', () => {
  const connections = [
    { id: 'local', kind: 'claude_local_login' },
    { id: 'key', kind: 'anthropic_key' },
  ];
  it('names the CLI for a local sign-in and the SDK for a key', () => {
    expect(runtimeLabel({ runtime: 'claude', connectionId: 'local' }, connections)).toBe(
      'Claude Code CLI',
    );
    expect(runtimeLabel({ runtime: 'claude', connectionId: 'key' }, connections)).toBe(
      'Claude Agent SDK',
    );
    expect(runtimeLabel({ runtime: 'claude', connectionId: null }, connections)).toBe(
      'Claude Agent SDK',
    );
    expect(runtimeLabel({ runtime: 'codex', connectionId: 'local' }, connections)).toBe(
      'Codex CLI',
    );
  });
});
