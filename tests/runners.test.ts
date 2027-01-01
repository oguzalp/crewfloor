import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { redact } from '../packages/shared/src';
import { assertSecureApiUrl } from '../apps/runner/src/config';
import { mintRunnerToken, runnerMayCall } from '../apps/api/src/runners';

describe('runner API_URL guard (#67)', () => {
  it.each([
    'https://crewfloor.example.com',
    'http://127.0.0.1:4310',
    'http://localhost:4310',
    'http://[::1]:4310',
  ])('accepts %s', (url) => expect(() => assertSecureApiUrl(url)).not.toThrow());
  it.each(['http://crewfloor.example.com', 'http://10.0.0.5:4310', 'ftp://127.0.0.2'])(
    'refuses %s',
    (url) => expect(() => assertSecureApiUrl(url)).toThrow(/https/),
  );
});

describe('runner credentials (#67)', () => {
  it('mints a cf_run_ token whose SHA-256 is the stored hash', () => {
    const { token, hash, prefix } = mintRunnerToken();
    expect(token).toMatch(/^cf_run_[\w-]{43}$/);
    expect(hash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(prefix).toBe(token.slice(0, 12));
  });
  it('is redacted in events and errors', () => {
    const { token } = mintRunnerToken();
    expect(redact(`runner said ${token} end`)).toBe('runner said [REDACTED] end');
  });
});

describe('runner route allowlist (#67)', () => {
  const remote = { id: 'r', isDefault: false };
  it.each([
    '/runner/heartbeat',
    '/runner/commands',
    '/runner/commands/abc/ack',
    '/runner/events',
    '/runner/projects',
    '/Runner/Events/',
    // #55: scoped to the runner's own projects and tests by the routes themselves.
    '/runner/project-files',
    '/runner/connections/0b6c8a2e-1f4d-4c1a-9b7e-3a2d5c6e7f80/test',
  ])('lets a non-default runner call %s', (path) => expect(runnerMayCall(remote, path)).toBe(true));
  it.each([
    '/runner/catalog',
    '/runner/plugins',
    '/runner/plugin-jobs/0b6c8a2e-1f4d-4c1a-9b7e-3a2d5c6e7f80',
    '/runner/mcp-catalog',
    '/runner/import',
    '/runner/reverts',
    '/runner/connections/abc/test',
    '/runner/commands/abc/ack/x',
  ])('keeps host-level %s for the default runner', (path) => {
    expect(runnerMayCall(remote, path)).toBe(false);
    expect(runnerMayCall({ id: 'd', isDefault: true }, path)).toBe(true);
  });
});
