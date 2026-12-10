import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createApiTokenSchema } from '../packages/shared/src';
import { allowedExternalTools, externalToolArgs } from '../packages/shared/src/external-mcp';
import { mintApiToken, tokenState } from '../apps/api/src/api-tokens';
import { MCP_SERVER_TESTED_VERSION, takeCall } from '../apps/api/src/mcp/server';
import { describeEvent } from '../apps/web/components/shell/lib/activity';
import { assertNotOwnMcp } from '../apps/api/src/mcp-routes';
import { controlPlaneSecrets } from '../apps/runner/src/config';

const now = new Date('2026-12-03T12:00:00Z');
const past = new Date('2026-12-01T00:00:00Z');
const future = new Date('2027-01-01T00:00:00Z');

describe('API tokens (#177)', () => {
  it('mints cf_pat_ tokens and stores only a SHA-256 hash', () => {
    const { token, hash, prefix } = mintApiToken();
    expect(token).toMatch(/^cf_pat_[A-Za-z0-9_-]{43}$/);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token.slice(7));
    expect(prefix).toBe(token.slice(0, 12));
    expect(mintApiToken().token).not.toBe(token);
  });

  it('tokenState: ok, expired, revoked; revoked wins over expired', () => {
    expect(tokenState({ expiresAt: null, revokedAt: null }, now)).toBe('ok');
    expect(tokenState({ expiresAt: future, revokedAt: null }, now)).toBe('ok');
    expect(tokenState({ expiresAt: past, revokedAt: null }, now)).toBe('expired');
    expect(tokenState({ expiresAt: now, revokedAt: null }, now)).toBe('expired');
    expect(tokenState({ expiresAt: null, revokedAt: past }, now)).toBe('revoked');
    expect(tokenState({ expiresAt: past, revokedAt: past }, now)).toBe('revoked');
  });

  it('defaults to read, tasks:write and runs:write for 90 days; approvals:decide is opt-in', () => {
    expect(createApiTokenSchema.parse({ name: '  Claude Code ' })).toEqual({
      name: 'Claude Code',
      scopes: ['read', 'tasks:write', 'runs:write'],
      expiresInDays: 90,
    });
    const opted = createApiTokenSchema.parse({
      name: 'x',
      scopes: ['read', 'approvals:decide', 'read'],
      expiresInDays: null,
    });
    expect(opted).toMatchObject({ scopes: ['read', 'approvals:decide'], expiresInDays: null });
  });

  it('refuses bad token input', () => {
    for (const bad of [
      { name: '' },
      { name: 'x'.repeat(81) },
      { name: 'x', scopes: [] },
      { name: 'x', scopes: ['admin'] },
      { name: 'x', expiresInDays: 0 },
      { name: 'x', userId: 'someone' },
    ])
      expect(createApiTokenSchema.safeParse(bad).success).toBe(false);
  });
});

describe('External MCP tools (#177)', () => {
  it('lists only the tools a token scope allows', () => {
    expect(allowedExternalTools(['read'])).toEqual([
      'list_projects',
      'list_agents',
      'list_tasks',
      'get_task',
      'get_run',
      'list_workflows',
      'list_goals',
      'list_approvals',
    ]);
    expect(allowedExternalTools(['tasks:write', 'runs:write'])).toEqual([
      'create_task',
      'update_task',
      'comment_task',
      'start_task',
      'start_workflow',
      'cancel_run',
    ]);
    expect(allowedExternalTools(['approvals:decide'])).toEqual(['decide_approval']);
  });

  it('validates tool arguments', () => {
    expect(externalToolArgs.list_tasks.parse({})).toEqual({ limit: 20 });
    expect(externalToolArgs.list_tasks.safeParse({ limit: 51 }).success).toBe(false);
    expect(externalToolArgs.list_tasks.safeParse({ status: 'later' }).success).toBe(false);
    expect(externalToolArgs.get_task.safeParse({ task_id: 'nope' }).success).toBe(false);
    expect(externalToolArgs.get_run.safeParse({}).success).toBe(false);
  });

  it('validates write tool arguments; the creating tools need a request_id', () => {
    const request_id = '7f0c6f53-7a1f-4b0e-9a55-0f3a1c2b3d4e';
    expect(externalToolArgs.create_task.parse({ title: ' Fix ', request_id })).toEqual({
      title: 'Fix',
      depends_on: [],
      request_id,
    });
    for (const tool of ['create_task', 'comment_task', 'start_task', 'start_workflow'] as const)
      expect(externalToolArgs[tool].shape).toHaveProperty('request_id');
    expect(externalToolArgs.create_task.safeParse({ title: 'Fix' }).success).toBe(false);
    expect(externalToolArgs.create_task.safeParse({ title: '', request_id }).success).toBe(false);
    const deps = Array.from({ length: 51 }, () => request_id);
    expect(
      externalToolArgs.create_task.safeParse({ title: 'x', request_id, depends_on: deps }).success,
    ).toBe(false);
    expect(
      externalToolArgs.comment_task.safeParse({ task_id: request_id, text: ' ', request_id })
        .success,
    ).toBe(false);
    expect(externalToolArgs.update_task.parse({ task_id: request_id, goal_id: null })).toEqual({
      task_id: request_id,
      goal_id: null,
    });
    // decide_approval has no way to say "always allow": the extra key is dropped.
    const decision = { approval_id: request_id, decision: 'allow', always: true };
    expect(externalToolArgs.decide_approval.parse(decision)).toEqual({
      approval_id: request_id,
      decision: 'allow',
    });
    expect(
      externalToolArgs.decide_approval.safeParse({ ...decision, decision: 'always' }).success,
    ).toBe(false);
  });

  it('refuses this API /mcp as a registry server, on any local host form', () => {
    for (const url of [
      'http://localhost:4310/mcp',
      'http://127.0.0.1:4310/mcp/',
      'http://127.0.0.2:4310/MCP?x=1',
      'http://[::1]:4310/mcp',
      'http://0.0.0.0:4310/mcp',
      'http://host.docker.internal:4310/mcp',
      'http://app.localhost:4310/mcp',
    ])
      expect(() => assertNotOwnMcp(url, 4310), url).toThrow(/own \/mcp endpoint/);
    for (const url of [
      null,
      'http://localhost:4311/mcp',
      'http://localhost:4310/api/mcp',
      'https://mcp.example.com:4310/mcp',
      'http://localhost/mcp',
    ])
      expect(() => assertNotOwnMcp(url, 4310), String(url)).not.toThrow();
  });

  it('never hands a personal token to a run', () => {
    expect(controlPlaneSecrets).toContain('CREWFLOOR_TOKEN');
  });

  it('allows 120 calls a minute per token, then names the wait', () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 120; i++) expect(takeCall('unit-a', t0 + i)).toBe(0);
    expect(takeCall('unit-a', t0 + 15_000)).toBe(45);
    expect(takeCall('unit-b', t0 + 15_000)).toBe(0);
    expect(takeCall('unit-a', t0 + 60_000)).toBe(0);
  });

  it('pins @modelcontextprotocol/server exactly at the tested version', () => {
    const pkg = JSON.parse(
      readFileSync(new URL('../apps/api/package.json', import.meta.url), 'utf8'),
    );
    expect(pkg.dependencies['@modelcontextprotocol/server']).toBe(MCP_SERVER_TESTED_VERSION);
  });

  it('shows external audit events in Activity', () => {
    const event = (outcome: string) =>
      describeEvent(
        {
          type: 'external',
          data: { tokenName: 'Codex', tool: 'get_task', outcome },
          at: now.toISOString(),
          runId: null,
        } as never,
        [],
      );
    expect(event('not_allowed')).toMatchObject({
      text: 'Codex: get_task refused (not allowed)',
      tags: ['external'],
    });
    expect(event('ok')?.text).toBe('Codex called get_task');
  });
});
