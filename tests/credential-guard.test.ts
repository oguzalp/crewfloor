import { describe, expect, it } from 'vitest';
import { ACP_PERMISSION, credentialAccess, decide } from '../packages/shared/src/index';
import { credentialPaths } from '../apps/runner/src/config';
import { opencodePermission } from '../apps/runner/src/acp-profiles';

const shielded = [
  '/opt/crewfloor/.env',
  '/home/me/.crewfloor/runner-key',
  '~/.crewfloor/runner-key',
];
const open = {
  read: 'allow',
  write: 'allow',
  bash: 'allow',
  push: 'deny',
  merge: 'deny',
  external: 'allow',
} as const;
const reason = "Agents may not read or change the runner's own credentials";

describe('#14 credentials guard', () => {
  it('denies Claude file tools on a credential file, whatever the permissions', () => {
    for (const toolName of ['Read', 'Edit', 'Write'])
      expect(
        decide(open, { toolName, input: { file_path: '/opt/crewfloor/.env' } }, null, shielded),
      ).toEqual({ decision: 'deny', reason });
    expect(
      decide(
        open,
        { toolName: 'Grep', input: { path: '/home/me/.crewfloor/runner-key', pattern: 'x' } },
        null,
        shielded,
      ).decision,
    ).toBe('deny');
  });

  it('denies shell commands that name a credential file, in Claude, Codex and ACP', () => {
    expect(
      decide(
        open,
        { toolName: 'Bash', input: { command: 'cat /opt/crewfloor/.env | grep TOKEN' } },
        null,
        shielded,
      ).decision,
    ).toBe('deny');
    expect(
      decide(
        open,
        { method: 'item/commandExecution/requestApproval', command: 'cat ~/.crewfloor/runner-key' },
        null,
        shielded,
      ).decision,
    ).toBe('deny');
    expect(
      decide(
        open,
        { method: ACP_PERMISSION, kind: 'execute', input: { command: 'head /opt/crewfloor/.env' } },
        null,
        shielded,
      ).decision,
    ).toBe('deny');
  });

  it('denies ACP reads by input path or location', () => {
    expect(
      credentialAccess(
        { method: ACP_PERMISSION, kind: 'read', input: { filePath: '/opt/crewfloor/.env' } },
        shielded,
      ),
    ).toBe(reason);
    expect(
      credentialAccess(
        {
          method: ACP_PERMISSION,
          kind: 'edit',
          locations: [{ path: '/home/me/.crewfloor/runner-key' }],
        },
        shielded,
      ),
    ).toBe(reason);
  });

  it('leaves other files and similar names alone', () => {
    expect(
      decide(open, { toolName: 'Read', input: { file_path: '/work/repo/.env' } }, null, shielded)
        .decision,
    ).toBe('allow');
    expect(
      decide(
        open,
        { toolName: 'Read', input: { file_path: '/opt/crewfloor/.env.example' } },
        null,
        shielded,
      ).decision,
    ).toBe('allow');
    expect(
      decide(
        open,
        { toolName: 'Bash', input: { command: 'ls ~/.crewfloor/worktrees' } },
        null,
        shielded,
      ).decision,
    ).toBe('allow');
    expect(decide(open, { toolName: 'Read', input: { file_path: '/opt/crewfloor/.env' } })).toEqual(
      { decision: 'allow' },
    );
  });

  it('beats an always-allow command rule', () => {
    const rules = { allow: ['cat:*'], deny: [] };
    expect(
      decide(
        open,
        { toolName: 'Bash', input: { command: 'cat /opt/crewfloor/.env' } },
        rules,
        shielded,
      ).decision,
    ).toBe('deny');
  });

  it('lists the runner .env and key file, with ~/ forms under home', () => {
    const paths = credentialPaths('/home/me');
    expect(paths).toContain('/home/me/.crewfloor/runner-key');
    expect(paths).toContain('~/.crewfloor/runner-key');
    expect(paths.some((p) => p.endsWith('/.env'))).toBe(true);
  });

  it('denies the files in OpenCode read and edit rules', () => {
    const rules = opencodePermission(open, null, ['/opt/crewfloor/.env']);
    expect(rules.read).toEqual({ '*': 'allow', '/opt/crewfloor/.env': 'deny' });
    expect(rules.edit).toEqual({ '*': 'ask', '/opt/crewfloor/.env': 'deny' });
    expect(opencodePermission({ ...open, read: 'deny' }, null, ['/x']).read).toBe('deny');
  });
});
