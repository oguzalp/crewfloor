import { describe, it, expect } from 'vitest';
import {
  canTransition,
  nextCron,
  observationFresh,
  parseSkill,
  redact,
  scheduleSchema,
  boundEventData,
} from '../packages/shared/src/index';
import { codexEvent } from '../apps/runner/src/codex';
describe('domain boundaries', () => {
  it('bounds large tool results and refuses incomplete approval previews', () => {
    expect(boundEventData('tool', { text: 'a'.repeat(200000) })).toMatchObject({ truncated: true });
    expect(
      JSON.stringify(boundEventData('artifact', { text: 'a'.repeat(500000) })).length,
    ).toBeLessThan(150000);
    expect(() => boundEventData('approval', { command: 'a'.repeat(200000) })).toThrow('too large');
    const wide = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => ['field' + i, '😀'.repeat(30000)]),
    );
    expect(
      new TextEncoder().encode(JSON.stringify(boundEventData('tool', wide))).length,
    ).toBeLessThan(120000);
  });
  it('never downgrades a terminal execution on delayed events', () => {
    expect(canTransition('completed', 'running')).toBe(false);
    expect(canTransition('running', 'waiting_approval')).toBe(true);
    expect(canTransition('cancelled', 'failed')).toBe(false);
  });
  it('computes weekdays and DST in the schedule timezone', () => {
    expect(
      nextCron('0 9 * * 1-5', 'Europe/Berlin', new Date('2026-03-27T09:00:00Z')).toISOString(),
    ).toBe('2026-03-30T07:00:00.000Z');
    expect(
      nextCron('0 9 * * *', 'Europe/Berlin', new Date('2026-10-24T08:00:00Z')).toISOString(),
    ).toBe('2026-10-25T08:00:00.000Z');
  });
  it('rejects an incomplete one-time schedule and invalid timezone', () => {
    const base = {
      name: 'test',
      kind: 'once',
      launch: {
        provider: 'codex',
        projectId: '00000000-0000-4000-8000-000000000001',
        prompt: 'hello',
      },
    };
    expect(scheduleSchema.safeParse(base).success).toBe(false);
    expect(
      scheduleSchema.safeParse({ ...base, at: '2026-09-12T00:00:00Z', timezone: 'Invalid/Zone' })
        .success,
    ).toBe(false);
    expect(scheduleSchema.parse({ ...base, at: '2026-09-12T00:00:00Z' }).timezone).toBe('UTC');
  });
  it('validates skill frontmatter and traversal-safe names', () => {
    expect(
      parseSkill('---\nname: code-review\ndescription: Review changes\n---\nInstructions'),
    ).toEqual({ slug: 'code-review', description: 'Review changes' });
    expect(() => parseSkill('---\nname: ../../escape\ndescription: bad\n---\n')).toThrow();
    expect(() => parseSkill('Instructions only')).toThrow();
  });
  it('redacts nested credentials and common secret-bearing log text', () => {
    const r = redact({
      authorization: 'Bearer verysecretvalue123456',
      nested: [{ text: 'api_key=abcd1234' }],
      output: 'sk-ant-123456789012345678901234',
    });
    expect(r.authorization).toBe('[REDACTED]');
    expect(r.nested[0].text).toBe('api_key=[REDACTED]');
    expect(r.output).toBe('[REDACTED]');
  });
  it('redacts the token shapes of code hosts, chat apps and cloud providers', () => {
    const body = 'a1B2'.repeat(9);
    // Put together here, so a secret scanner does not take the samples for real tokens.
    const samples = [
      ['ghp_', body],
      ['ghs_', body],
      ['github_pat_', body],
      ['cf_pat_', body],
      ['glpat-', body],
      ['xoxb-', body],
      ['ya29.', body],
      ['AKIA', 'ABCDEFGHIJKLMNOP'],
      ['whsec_', body],
    ].map((parts) => parts.join(''));
    for (const token of samples) expect(redact(`got ${token} back`)).toBe('got [REDACTED] back');
  });
  it('redacts a password in an address and a private key, and leaves other text alone', () => {
    expect(redact('clone https://me:hunter2@github.com/a/b.git')).toBe(
      'clone https://me:[REDACTED]@github.com/a/b.git',
    );
    const pem = (kind: string) => `-----${kind} RSA PRIVATE KEY-----`;
    expect(redact(`x\n${pem('BEGIN')}\nProc-Type: 4\nabc\n${pem('END')}\ny`)).toBe(
      'x\n[REDACTED]\ny',
    );
    for (const plain of ['http://127.0.0.1:4310/a@b', 'git@github.com:a/b.git', 'ghp_short'])
      expect(redact(plain)).toBe(plain);
  });
  it('drops the NUL character, which PostgreSQL refuses to store', () => {
    const r = redact({ ['a\0b']: [{ result: 'PK\u0003\u0004\0\0zip' }] });
    expect(r).toEqual({ ab: [{ result: 'PK\u0003\u0004zip' }] });
  });
  it('treats stale observations separately from status', () => {
    expect(
      observationFresh('2026-09-11T00:00:00Z', new Date('2026-09-11T00:02:00Z').getTime()),
    ).toBe(false);
  });
  it('maps explicit Codex subagent IDs, never inventing relationships', () => {
    const events = codexEvent('item/completed', {
      threadId: 'parent',
      item: {
        type: 'collabAgentToolCall',
        tool: 'spawnAgent',
        receiverThreadIds: ['child'],
        status: 'completed',
        agentsStates: { child: { status: 'running' } },
      },
    });
    expect(events.find((x) => x.type === 'session')?.data).toMatchObject({
      nativeId: 'child',
      parentId: 'parent',
      status: 'running',
      provider: 'codex',
    });
    expect(
      codexEvent('item/agentMessage/delta', { delta: 'Spawned a child' }).some(
        (x) => x.type === 'session',
      ),
    ).toBe(false);
  });
});
