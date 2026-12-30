import os from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import { runExtensionCommand, scanExtensions } from '../apps/runner/src/extensions';
import { runnerMayCall } from '../apps/api/src/runners';

vi.mock('../apps/runner/src/extension-registry', async () => {
  const { exampleRunnerExtension } = await import('./fixtures/example-extension/runner');
  const failing = {
    manifest: { id: 'failing', name: 'Failing', version: '1.0.0', apiVersion: 1 },
    scan: async () => {
      throw new Error('no such tool');
    },
  };
  return { runnerExtensions: [failing, exampleRunnerExtension] };
});

describe('extensions on the runner (#17)', () => {
  const host = ['extensions/example-notes/host', { hostname: os.hostname() }];

  it('runs a command and reports to the routes of its extension', async () => {
    const api = vi.fn().mockResolvedValue({ ok: true });
    await runExtensionCommand({ type: 'extension.example-notes.scan', payload: {} }, api);
    expect(api.mock.calls).toEqual([host]);
  });

  it('refuses a command of an extension it does not have, or one the extension does not know', async () => {
    const run = (type: string) => runExtensionCommand({ type, payload: {} }, vi.fn());
    await expect(run('extension.other.scan')).rejects.toThrow('Extension other is not part of');
    for (const name of ['nope', 'constructor'])
      await expect(run(`extension.example-notes.${name}`)).rejects.toThrow(`no command ${name}`);
  });

  it('scans each extension by itself and names the one that fails', async () => {
    const api = vi.fn().mockResolvedValue({ ok: true });
    const results = await Promise.allSettled(scanExtensions(api).map((scan) => scan()));
    expect(results.map((x) => x.status)).toEqual(['rejected', 'fulfilled']);
    expect(String((results[0] as PromiseRejectedResult).reason)).toBe(
      'Error: Failing: no such tool',
    );
    expect(api.mock.calls).toEqual([host]);
  });

  it('lets a runner that is not the default one report for extensions, and nothing more', () => {
    const other = { id: 'x', isDefault: false };
    expect(runnerMayCall(other, '/runner/extensions/example-notes/host')).toBe(true);
    for (const path of [
      '/runner/extensions',
      '/runner/extensions/a/../../catalog',
      '/runner/catalog',
    ])
      expect(runnerMayCall(other, path)).toBe(false);
  });
});
