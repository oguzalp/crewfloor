import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { eventSchema } from '../packages/shared/src';
import { demoRefuses } from '../apps/api/src/auth-routes';
import { demoDatabaseName } from '../apps/api/src/demo/reset';
import { kindOf, scenario, type ScenarioInput } from '../apps/api/src/demo/scenarios';
import { demoAgents, demoBacklog, demoTasks } from '../apps/api/src/demo/seed-data';
import { agentNameMaxLength } from '../packages/shared/src/agents';

const input = (over: Partial<ScenarioInput> = {}): ScenarioInput => ({
  runId: randomUUID(),
  provider: 'claude',
  model: 'claude-sonnet-5-5',
  prompt: 'Make CSV export idempotent',
  path: '/demo/lumen-api',
  effort: 'medium',
  ...over,
});
const asEvents = (steps: ReturnType<typeof scenario>, runId: string) =>
  steps.map((step, sequence) =>
    eventSchema.parse({
      id: randomUUID(),
      runId,
      sourceId: 'demo-runner:test',
      sequence,
      type: step.type,
      data: step.data,
      at: new Date().toISOString(),
    }),
  );

describe('public demo: read-only guest', () => {
  it('refuses a viewer every write but sign-out, only in a demo', () => {
    expect(demoRefuses({ role: 'viewer' }, 'POST', '/tasks', true)).toBe(true);
    expect(demoRefuses({ role: 'viewer' }, 'POST', '/auth/password', true)).toBe(true);
    expect(demoRefuses({ role: 'viewer' }, 'post', '/auth/sessions/revoke-others', true)).toBe(
      true,
    );
    expect(demoRefuses({ role: 'viewer' }, 'POST', '/auth/logout/', true)).toBe(false);
    expect(demoRefuses({ role: 'viewer' }, 'GET', '/state', true)).toBe(false);
    // The demo's own owner session keeps the floor moving.
    expect(demoRefuses({ role: 'owner' }, 'POST', '/runs', true)).toBe(false);
    expect(demoRefuses({ role: 'viewer' }, 'POST', '/auth/password', false)).toBe(false);
  });

  it('resets only a database whose name says demo', () => {
    expect(demoDatabaseName('crewfloor_demo')).toBe(true);
    expect(demoDatabaseName('Crewfloor-Demo')).toBe(true);
    expect(demoDatabaseName('crewfloor')).toBe(false);
    expect(demoDatabaseName('postgres')).toBe(false);
  });
});

describe('public demo: scripted runs', () => {
  it('plays valid runner events that start running and end completed', () => {
    const run = input();
    const events = asEvents(scenario(run), run.runId);
    expect(events[0]).toMatchObject({ type: 'status', data: { status: 'running' } });
    expect(events.at(-1)).toMatchObject({ type: 'status', data: { status: 'completed' } });
    expect(events.some((e) => e.type === 'usage')).toBe(true);
    expect(events.some((e) => e.type === 'artifact')).toBe(true);
    // Every started tool completes.
    const started = events.filter((e) => e.type === 'tool' && e.data.phase === 'started');
    const done = new Set(
      events.filter((e) => e.data.phase === 'completed').map((e) => String(e.data.id)),
    );
    expect(started.every((e) => done.has(String(e.data.id)))).toBe(true);
  });

  it('is the same script for the same run', () => {
    const run = input();
    const strip = (steps: ReturnType<typeof scenario>) =>
      steps.map((s) => [s.type, s.delayMs, (s.data as { text?: string }).text]);
    expect(strip(scenario(run))).toEqual(strip(scenario(run)));
  });

  it('asks for one permission when told to, and can end failed', () => {
    const run = input({ prompt: 'Apex trigger handler' });
    const approvals = scenario(run, { approval: true }).filter((s) => s.type === 'approval');
    expect(approvals).toHaveLength(1);
    expect(approvals[0].data).toMatchObject({ toolName: 'Bash' });
    expect(String((approvals[0].data.input as { command: string }).command)).toMatch(/^sf /);
    const failed = scenario(run, { fail: true });
    expect(failed.at(-1)).toMatchObject({ type: 'status', data: { status: 'failed' } });
  });

  it('reports usage in the shape each provider is priced from', () => {
    const codex = input({ provider: 'codex', model: 'gpt-6.2-sol' });
    const usage = scenario(codex).filter((s) => s.type === 'usage');
    expect(usage.at(-1)!.data).toMatchObject({ model: 'gpt-6.2-sol', total: expect.any(Object) });
    const claude = scenario(input()).filter((s) => s.type === 'usage');
    expect(Object.keys(claude.at(-1)!.data.modelUsage as object)).toEqual(['claude-sonnet-5-5']);
  });

  it('picks the kind of work from the prompt', () => {
    expect(kindOf('Bulk-safe Contact trigger handler in Apex')).toBe('salesforce');
    expect(kindOf('Fix the flaky export test')).toBe('qa');
    expect(kindOf('Review the export pull request')).toBe('review');
    expect(kindOf('Add keyboard shortcuts to the editor')).toBe('web');
  });
});

describe('public demo: seed data', () => {
  it('names only agents that exist, within the name limit', () => {
    const keys = new Set(demoAgents.map((a) => a.key));
    for (const a of demoAgents) {
      expect(a.name.length).toBeLessThanOrEqual(agentNameMaxLength);
      if (a.reportsTo) expect(keys.has(a.reportsTo)).toBe(true);
    }
    for (const t of [...demoTasks, ...demoBacklog]) expect(keys.has(t.agent)).toBe(true);
  });
});
