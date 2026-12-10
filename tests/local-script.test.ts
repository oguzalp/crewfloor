import { describe, expect, it, vi } from 'vitest';
import { doctor } from '../scripts/doctor.mjs';
import { refuseRunningRunner, runnerStartAction } from '../scripts/runner-guard.mjs';

describe('restore runner guard', () => {
  const alive = vi.fn();
  const readPid = async () => '4242';
  it('refuses while the runner is alive', async () => {
    await expect(refuseRunningRunner({ readPid, kill: alive, env: {} })).rejects.toThrow(
      'Stop the host runner',
    );
    await expect(
      refuseRunningRunner({ readPid, kill: alive, env: { CREWFLOOR_RESTORE_BY_RUNNER: '4243' } }),
    ).rejects.toThrow('Stop the host runner');
  });
  it('allows only the runner whose PID matches the env value', async () => {
    await expect(
      refuseRunningRunner({ readPid, kill: alive, env: { CREWFLOOR_RESTORE_BY_RUNNER: '4242' } }),
    ).resolves.toBeUndefined();
  });
  it('allows a missing PID file or a dead runner', async () => {
    const missing = () => Promise.reject(Object.assign(new Error('x'), { code: 'ENOENT' }));
    await expect(refuseRunningRunner({ readPid: missing, kill: alive, env: {} })).resolves.toBe(
      undefined,
    );
    const dead = () => {
      throw Object.assign(new Error('x'), { code: 'ESRCH' });
    };
    await expect(refuseRunningRunner({ readPid, kill: dead, env: {} })).resolves.toBeUndefined();
  });
});

describe('local doctor', () => {
  it('succeeds only when commands and API health succeed', async () => {
    const run = vi.fn();
    const fetchHealth = vi
      .fn()
      .mockResolvedValue({ ok: true, status: 200, text: async () => '{}' });
    expect(
      await doctor({ run, fetch: fetchHealth, env: { API_URL: 'http://api.test' }, log: vi.fn() }),
    ).toBe(true);
    expect(run).toHaveBeenCalledTimes(4);
    expect(fetchHealth).toHaveBeenCalledWith('http://api.test/api/v1/health');
  });

  it('exits unsuccessfully when the API health check fails', async () => {
    const log = vi.fn();
    expect(
      await doctor({
        run: vi.fn(),
        fetch: vi.fn().mockResolvedValue({ ok: false, status: 503, text: async () => '{}' }),
        env: {},
        log,
      }),
    ).toBe(false);
    expect(log).toHaveBeenCalledWith('API is not healthy: API health returned 503');
  });
});

describe('local doctor agents section (#145)', () => {
  const token = 'runner-token-secret-abcdefghijkl';
  const warn = {
    ruleId: 'effort-max-default',
    severity: 'warn',
    agentName: 'Dev',
    title: 'Effort is max',
    evidence: { effort: 'max' },
    fix: { kind: 'patch', patch: { effort: 'high' } },
  };
  const info = {
    ...warn,
    ruleId: 'no-run-cap',
    severity: 'info',
    fix: { kind: 'manual', steps: ['Set a cap'] },
  };
  const api = (findings: object[]) =>
    vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      text: async () => '{}',
      json: async () => (url.endsWith('/doctor') ? { findings, skipped: [] } : {}),
    }));
  const check = async (
    args: string[],
    fetch = api([warn]),
    env: object = { RUNNER_TOKEN: token },
  ) => {
    const log = vi.fn();
    const ok = await doctor({ run: vi.fn(), fetch, env, log, args });
    return { ok, out: log.mock.calls.map((c) => c.join(' ')).join('\n'), fetch };
  };

  it('prints findings with the runner token and keeps exit 0 on warnings without --strict', async () => {
    const { ok, out, fetch } = await check([]);
    expect(ok).toBe(true);
    expect(out).toContain('warn  Dev  effort-max-default  Effort is max → set effort high');
    expect(fetch).toHaveBeenCalledWith('http://127.0.0.1:4310/api/v1/doctor', {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(out).not.toContain(token);
  });

  it('--strict fails on a warning only', async () => {
    expect((await check(['--strict'])).ok).toBe(false);
    expect((await check(['--strict'], api([info]))).ok).toBe(true);
  });

  it('--json prints only the report and skips the environment checks', async () => {
    const log = vi.fn();
    const run = vi.fn();
    await doctor({ run, fetch: api([warn]), env: { RUNNER_TOKEN: token }, log, args: ['--json'] });
    expect(run).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0][0]).findings[0].ruleId).toBe('effort-max-default');
  });

  it('a missing token or a down API leaves the default exit alone but fails --agents and --strict', async () => {
    const missing = await check([], api([]), {});
    expect(missing).toMatchObject({ ok: true });
    expect(missing.out).toContain('not checked: RUNNER_TOKEN is not set');
    expect((await check(['--agents'], api([]), {})).ok).toBe(false);
    const down = vi.fn(async (url: string) => {
      if (url.endsWith('/doctor')) throw new Error('fetch failed');
      return { ok: true, status: 200, text: async () => '{}' };
    });
    const result = await check(['--strict'], down);
    expect(result.ok).toBe(false);
    expect(result.out).toContain('not checked: the API is unreachable (fetch failed)');
    expect(result.out).not.toContain(token);
    const refused = vi.fn(async () => ({ ok: false, status: 401, text: async () => '' }));
    expect((await check(['--agents'], refused)).out).toContain('the doctor API returned 401');
  });
});

describe('start:local runner rev check', () => {
  const at = (o: object) =>
    runnerStartAction({ alive: true, runningRev: 'a', checkoutRev: 'b', inFlight: 0, ...o });
  it('starts a runner that is not alive', () => {
    expect(at({ alive: false, inFlight: 3 })).toBe('start');
  });
  it('keeps a runner on the checkout rev', () => {
    expect(at({ checkoutRev: 'a', inFlight: 2 })).toBe('keep');
  });
  it('restarts an idle runner on another or unknown rev', () => {
    expect(at({})).toBe('restart');
    expect(at({ runningRev: null })).toBe('restart');
    expect(at({ runningRev: null, checkoutRev: null })).toBe('restart');
  });
  it('keeps a stale runner with commands in flight', () => {
    expect(at({ inFlight: 1 })).toBe('keep-busy');
    expect(at({ runningRev: null, inFlight: 2 })).toBe('keep-busy');
  });
});
