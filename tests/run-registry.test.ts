import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRunRegistry } from '../apps/runner/src/run-registry';
import { codexAdapter } from '../apps/runner/src/codex';
import { runnerConfig } from '../apps/runner/src/config';

const original = runnerConfig.codex;
beforeAll(async () => {
  runnerConfig.codex = fileURLToPath(new URL('./fixtures/codex-protocol.mjs', import.meta.url));
  await fs.chmod(runnerConfig.codex, 0o755);
});
afterAll(() => {
  runnerConfig.codex = original;
});

describe('runner cancel decision', () => {
  it('aborts two concurrent fixture runs and both adapters settle', async () => {
    const runs = createRunRegistry();
    const execute = (id: string) => {
      runs.claim(id);
      const controller = runs.start(id);
      return codexAdapter
        .run(
          {
            id,
            projectId: 'fixture',
            provider: 'codex',
            prompt: 'cancel',
            model: '',
            baseRef: 'HEAD',
            path: path.resolve('tests'),
            skillIds: [],
            skills: [],
          },
          { signal: controller.signal, approve: async () => false, emit: async () => {} },
        )
        .finally(() => runs.finish(id));
    };
    const pending = [execute('a'), execute('b')].map((p) =>
      p.then(
        () => 'ok',
        (e) => e.message,
      ),
    );
    const signals = [runs.get('a')!.signal, runs.get('b')!.signal];
    await new Promise((r) => setTimeout(r, 150));
    expect([runs.cancel('a'), runs.cancel('b')]).toEqual(['aborted', 'aborted']);
    const outcomes = await Promise.all(pending);
    expect(outcomes.every((x) => /interrupted/.test(x))).toBe(true);
    expect(signals.every((s) => s.aborted)).toBe(true);
    expect(runs.size()).toBe(0);
  });

  it('defers a cancel between claim and start, then starts aborted', () => {
    const runs = createRunRegistry();
    runs.claim('r');
    expect(runs.cancel('r')).toBe('deferred');
    expect(runs.start('r').signal.aborted).toBe(true);
  });

  it('calls a cancel for an unknown or finished run an orphan', () => {
    const runs = createRunRegistry();
    expect(runs.cancel('unknown')).toBe('orphan');
    runs.claim('done');
    runs.start('done');
    runs.finish('done');
    runs.release('done');
    expect(runs.cancel('done')).toBe('orphan');
  });

  it('forgets a deferred cancel when the launch never started', () => {
    const runs = createRunRegistry();
    runs.claim('lost');
    runs.cancel('lost');
    runs.release('lost');
    runs.claim('lost');
    expect(runs.start('lost').signal.aborted).toBe(false);
  });
});
