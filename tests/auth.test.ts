import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { passwordProblem, setupSchema, usernameSchema } from '../packages/shared/src';
import {
  ABSOLUTE_MS,
  IDLE_MS,
  attemptLimiter,
  hashPassword,
  hashToken,
  sessionState,
  verifyPassword,
} from '../apps/api/src/auth';
import { assertSecrets, config, secretKeyWarning } from '../apps/api/src/config';

const now = new Date('2026-12-06T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const later = (ms: number) => new Date(now.getTime() + ms);

describe('sessionState (#135)', () => {
  it.each([
    ['fresh', { lastSeenAt: now, expiresAt: later(ABSOLUTE_MS) }, 'ok'],
    ['idle just under 7 days', { lastSeenAt: ago(IDLE_MS - 1), expiresAt: later(1) }, 'ok'],
    ['idle 7 days', { lastSeenAt: ago(IDLE_MS), expiresAt: later(1) }, 'idle'],
    ['past 30 days though active', { lastSeenAt: now, expiresAt: now }, 'expired'],
    ['both', { lastSeenAt: ago(IDLE_MS + 1), expiresAt: ago(1) }, 'expired'],
  ])('%s', (_name, row, state) => {
    expect(sessionState(row, now)).toBe(state);
  });
});

describe('password policy', () => {
  it('asks for 12–256 characters and refuses the username, with no composition rules', () => {
    expect(passwordProblem('owner', 'short')).toMatch(/12/);
    expect(passwordProblem('owner', 'x'.repeat(257))).toMatch(/256/);
    expect(passwordProblem('owner-name-12', 'Owner-Name-12')).toMatch(/username/);
    expect(passwordProblem('owner', 'all lower case words')).toBeNull();
  });
  it('stores usernames lower-case and checks their characters', () => {
    expect(usernameSchema.parse(' Oguz.A ')).toBe('oguz.a');
    expect(usernameSchema.safeParse('ab').success).toBe(false);
    expect(usernameSchema.safeParse('has space').success).toBe(false);
    expect(
      setupSchema.safeParse({ appToken: 't', username: 'owner', password: 'short' }).success,
    ).toBe(false);
  });
});

describe('hashing', () => {
  it('stores argon2id with the OWASP parameters and verifies it', async () => {
    const stored = await hashPassword('correct horse battery');
    expect(stored).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(stored, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(stored, 'wrong horse battery')).toBe(false);
  });
  it('keys a session by the SHA-256 of its token, never the token', () => {
    const token = 'raw-token';
    expect(hashToken(token)).toBe(createHash('sha256').update(token).digest('hex'));
    expect(hashToken(token)).not.toContain(token);
  });
});

describe('attemptLimiter', () => {
  it('blocks a key after the limit within the window, and clears on success or expiry', () => {
    const limiter = attemptLimiter(5, 1000);
    for (let i = 0; i < 5; i++) {
      expect(limiter.blocked('a', 0)).toBe(false);
      limiter.fail('a', 0);
    }
    expect(limiter.blocked('a', 999)).toBe(true);
    expect(limiter.blocked('b', 999)).toBe(false);
    expect(limiter.blocked('a', 1000)).toBe(false);
    limiter.clear('a');
    expect(limiter.blocked('a', 0)).toBe(false);
  });
});

describe('assertSecrets (#69)', () => {
  const app = 'a'.repeat(24);
  const check = (appToken: string, runnerToken: string) => () => {
    Object.assign(config, { appToken, runnerToken });
    assertSecrets();
  };
  it('accepts an unset RUNNER_TOKEN for a hosted control plane', () => {
    expect(check(app, '')).not.toThrow();
  });
  it('accepts a separate, long RUNNER_TOKEN', () => {
    expect(check(app, 'r'.repeat(24))).not.toThrow();
  });
  it.each([
    ['a short RUNNER_TOKEN', app, 'r'.repeat(23)],
    ['a RUNNER_TOKEN equal to APP_TOKEN', app, app],
    ['a short APP_TOKEN', 'a'.repeat(23), ''],
  ])('refuses %s', (_name, appToken, runnerToken) => {
    expect(check(appToken, runnerToken)).toThrow();
  });
});

describe('secretKeyWarning (#47)', () => {
  it('is quiet for a 32-byte base64 key', () => {
    expect(secretKeyWarning(Buffer.alloc(32, 7).toString('base64'))).toBeUndefined();
  });
  it('names the variable when the key is missing or the wrong size', () => {
    expect(secretKeyWarning('')).toMatch(/CREWFLOOR_SECRET_KEY is not set/);
    expect(secretKeyWarning(Buffer.alloc(16).toString('base64'))).toMatch(/not 32 bytes/);
  });
});
