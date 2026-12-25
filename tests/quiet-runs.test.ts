import { describe, expect, it } from 'vitest';
import { quietFor, quietRuns, quietRunsSchema } from '../packages/shared/src/index';
import { quietSince, type QuietFacts } from '../apps/api/src/quiet-runs';
import { isQuiet, lastActivity } from '../apps/web/components/runs/quiet';

const MIN = 60_000;
const NOW = Date.parse('2026-12-25T12:00:00Z');
const LIMIT = 20 * MIN;
const facts = (more: Partial<QuietFacts> = {}): QuietFacts => ({
  status: 'running',
  reason: null,
  asking: false,
  since: NOW - 25 * MIN,
  quietSince: null,
  online: true,
  watchedSince: NOW - 600 * MIN,
  ...more,
});
const rule = (more: Partial<QuietFacts> = {}, limit: number | null = LIMIT) =>
  quietSince(facts(more), limit, NOW);

describe('quiet runs (#189)', () => {
  it('marks a run without a sign of life for the set time', () => {
    expect(rule()).toBe(NOW - 25 * MIN);
    expect(rule({ since: NOW - 19 * MIN })).toBeNull();
  });
  it('never marks a run that waits for a person or a limit, or has not started', () => {
    expect(rule({ status: 'waiting_approval' })).toBeNull();
    expect(rule({ asking: true })).toBeNull();
    expect(rule({ status: 'queued', reason: 'provider_limit' })).toBeNull();
    expect(rule({ status: 'queued', reason: 'slots_full' })).toBeNull();
    expect(rule({ status: 'dispatching' })).toBeNull();
    expect(rule({ status: 'failed', quietSince: NOW - 25 * MIN })).toBeNull();
  });
  it('counts only the time it was watching, so waking up marks nothing', () => {
    const night = { since: NOW - 500 * MIN };
    expect(rule({ ...night, watchedSince: NOW - MIN })).toBeNull();
    expect(rule({ ...night, watchedSince: NOW - 20 * MIN })).toBe(NOW - 500 * MIN);
  });
  it('keeps a mark until there is a sign of life, also after a restart or with the runner gone', () => {
    const marked = { quietSince: NOW - 25 * MIN };
    expect(rule({ ...marked, watchedSince: NOW })).toBe(NOW - 25 * MIN);
    expect(rule({ ...marked, online: false })).toBe(NOW - 25 * MIN);
    expect(rule({ ...marked, since: NOW - MIN })).toBeNull();
    expect(rule({ online: false })).toBeNull();
  });
  it('marks queued work that its offline runner keeps waiting', () => {
    const queued = { status: 'queued', reason: 'runner_offline', online: false };
    expect(rule(queued)).toBe(NOW - 25 * MIN);
    expect(rule({ ...queued, watchedSince: NOW - MIN })).toBeNull();
  });
  it('marks nothing when it is off', () => {
    expect(rule({}, null)).toBeNull();
    expect(rule({ quietSince: NOW - 25 * MIN }, null)).toBeNull();
  });
  it('reads the setting, with 20 minutes at first and for a damaged value', () => {
    expect(quietRuns(undefined)).toEqual({ minutes: 20 });
    expect(quietRuns({ minutes: null })).toEqual({ minutes: null });
    expect(quietRuns({ minutes: 'x' })).toEqual({ minutes: 20 });
    expect(quietRunsSchema.safeParse({ minutes: 4 }).success).toBe(false);
    expect(quietRunsSchema.safeParse({ minutes: 241 }).success).toBe(false);
  });
  it('says how long and what came last', () => {
    expect(quietFor(new Date(NOW - 25.9 * MIN), NOW)).toBe('25 min');
    expect(quietFor(new Date(NOW - 125 * MIN), NOW)).toBe('2 h 5 min');
    expect(quietFor(new Date(NOW - 120 * MIN), NOW)).toBe('2 h');
    expect(isQuiet({ status: 'queued', quietSince: 'x' })).toBe(false);
    const tool = (data: object) => ({ type: 'tool', at: 'T', data });
    const start = tool({ phase: 'started', id: '1', name: 'Bash', input: { command: 'sleep 9' } });
    const usage = { type: 'usage', at: 'U', data: {} };
    expect(lastActivity([start, usage])).toEqual({ text: 'it started Bash (sleep 9)', at: 'T' });
    const end = tool({ phase: 'completed', id: '1', result: 'x' });
    expect(lastActivity([start, end])!.text).toBe('it finished Bash (sleep 9)');
    const codex = tool({ phase: 'started', type: 'commandExecution', command: 'npm test' });
    expect(lastActivity([codex])!.text).toBe('it started commandExecution (npm test)');
    expect(lastActivity([{ type: 'message', at: 'T', data: {} }])!.text).toBe('it wrote a message');
    expect(lastActivity([usage])).toBeNull();
  });
});
