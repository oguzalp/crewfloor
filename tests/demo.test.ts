import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  agentNoteTextSchema,
  eventSchema,
  parseDiff,
  reportTestsSchema,
  stepReportSchema,
  workflowSchema,
} from '../packages/shared/src';
import { demoRefuses } from '../apps/api/src/auth-routes';
import { demoDatabaseName } from '../apps/api/src/demo/reset';
import { scenario, stepOf, type ScenarioInput } from '../apps/api/src/demo/scenarios';
import {
  demoAgents,
  demoBacklog,
  demoChats,
  demoNotes,
  demoSchedules,
  demoTasks,
  demoWorkflows,
  stepPrompts,
  workflowSteps,
} from '../apps/api/src/demo/seed-data';
import { stories, storyFor } from '../apps/api/src/demo/stories';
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
  steps
    .filter((step) => step.type !== 'platform')
    .map((step, sequence) =>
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
    const run = input({
      prompt: 'Bulk-safe Contact trigger handler in Apex',
      path: '/demo/lumen-salesforce',
    });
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

  it('plays the story of the task the prompt names', () => {
    const run = input({ prompt: 'Make CSV export idempotent\n\nThe brief.' });
    const story = stories['Make CSV export idempotent']!;
    const texts = scenario(run).map((s) => s.data.text);
    expect(texts).toContain(story.intro);
    expect(texts).toContain(story.answer);
    expect(storyFor('Something nobody wrote a story for').files).toBeUndefined();
  });

  it('sends the first review back and accepts the second round', () => {
    const title = 'Make CSV export idempotent';
    const prompt = stepPrompts.review.replace('{{task.title}}', title);
    expect(stepOf(prompt)).toBe('review');
    expect(stepOf(title)).toBeNull();
    const report = (round: number) =>
      stepReportSchema.parse(
        scenario(input({ prompt }), { report: true, round }).find((s) => s.data.kind === 'report')!
          .data.report,
      ).status;
    expect([report(1), report(2)]).toEqual(['failed', 'success']);
  });

  it('only writes a plan when it is asked to plan', () => {
    const planned = demoTasks.filter((t) => t.planFirst);
    expect(planned.length).toBeGreaterThan(0);
    for (const { title } of planned) {
      const steps = scenario(input({ prompt: title }), { plan: true });
      expect(steps.some((s) => s.type === 'artifact')).toBe(false);
      expect(steps.filter((s) => s.type === 'platform').map((s) => s.data.tool)).toEqual([
        'add_deliverable',
      ]);
    }
  });

  it.each(Object.entries(stories))('%s: its changes and tool calls are valid', (title, story) => {
    const files = [...(story.files ?? []), ...(story.sentBack?.files ?? [])];
    for (const { lines } of files) expect(lines.every((l) => /^[ +-]/.test(l))).toBe(true);
    for (const round of story.sentBack ? [1, 2] : [1]) {
      const steps = scenario(input({ prompt: title }), { round });
      const diff = steps.filter((s) => s.type === 'artifact').at(-1);
      const changed = round === 1 ? (story.files ?? []) : files;
      const parsed = diff ? parseDiff(String(diff.data.text)) : [];
      expect(parsed).toHaveLength(new Set(changed.map((f) => f.path)).size);
      for (const { data } of steps.filter((s) => s.type === 'platform')) {
        const { tool, body } = data as { tool: string; body: { text: string } };
        if (tool === 'report_tests') reportTestsSchema.parse(body);
        if (tool === 'suggest_note') agentNoteTextSchema.parse(body.text);
      }
    }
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

  it('has a story for everything an agent is asked', () => {
    const asked = [
      ...[...demoTasks, ...demoBacklog].map((t) => t.title),
      ...demoSchedules.map((s) => s.task),
      ...demoChats.flatMap((c) => c.messages),
    ];
    for (const title of asked) expect(Object.keys(stories)).toContain(title);
  });

  it('names each task once, and only earlier tasks as dependencies', () => {
    const titles = [...demoTasks, ...demoBacklog].map((t) => t.title);
    expect(new Set(titles).size).toBe(titles.length);
    [...demoTasks, ...demoBacklog].forEach((task, i) => {
      for (const title of task.dependsOn ?? []) expect(titles.slice(0, i)).toContain(title);
    });
  });

  it('seeds workflows and notes the API accepts', () => {
    for (const { key, name } of demoWorkflows) {
      const steps = workflowSteps(key, () => randomUUID());
      const parsed = workflowSchema.safeParse({ projectId: randomUUID(), name, steps });
      expect(parsed.error?.issues).toBeUndefined();
    }
    for (const { text } of demoNotes)
      expect(agentNoteTextSchema.safeParse(text).success).toBe(true);
  });
});
