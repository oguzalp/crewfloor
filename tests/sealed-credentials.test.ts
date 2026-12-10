import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { connectionSchema, sealSecret } from '../packages/shared/src/index';
import { loadRunnerKey, openSecret } from '../apps/runner/src/runner-key';
import { providerEnvironment, resolveSecret } from '../apps/runner/src/config';

const SECRET = 'crewfloor-sealed-sentinel-4Hq8Zp2Wn';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewfloor-key-'));
const key = loadRunnerKey(path.join(dir, 'a', 'runner-key'), '');
const other = loadRunnerKey(path.join(dir, 'b', 'runner-key'), '');

describe('runner key', () => {
  it('is created once with mode 0600 and read back unchanged', () => {
    const file = path.join(dir, 'a', 'runner-key');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(loadRunnerKey(file, '')).toEqual(key);
    expect(key.keyId).toMatch(/^[0-9a-f]{16}$/);
    expect(other.keyId).not.toBe(key.keyId);
  });
  it('prefers CREWFLOOR_RUNNER_KEY and refuses a damaged key without quoting it', () => {
    const jwk = fs.readFileSync(path.join(dir, 'b', 'runner-key'), 'utf8');
    expect(loadRunnerKey(path.join(dir, 'a', 'runner-key'), jwk).keyId).toBe(other.keyId);
    const damaged = () => loadRunnerKey('/nonexistent', 'not-json-' + SECRET);
    expect(damaged).toThrow('CREWFLOOR_RUNNER_KEY does not hold a P-256 private key');
    expect(() => damaged()).not.toThrow(SECRET);
  });
});

describe('browser seal and runner open', () => {
  it('round-trips through the browser format', async () => {
    const sealed = await sealSecret(SECRET, key);
    expect(sealed).not.toContain(SECRET);
    expect(Buffer.from(sealed, 'base64').toString('latin1')).not.toContain(SECRET);
    expect(openSecret(sealed, key.keyId, key)).toBe(SECRET);
    // Fresh ephemeral key and IV each time.
    expect(await sealSecret(SECRET, key)).not.toBe(sealed);
  });
  it('refuses another key id and another runner key', async () => {
    const sealed = await sealSecret(SECRET, key);
    expect(() => openSecret(sealed, other.keyId, key)).toThrow('another runner key');
    // Same key id claimed, wrong private key: HKDF info and ECDH both differ, GCM refuses.
    expect(() => openSecret(sealed, other.keyId, other)).toThrow('does not open');
  });
  it('refuses tampered ciphertext and a malformed envelope', async () => {
    const bytes = Buffer.from(await sealSecret(SECRET, key), 'base64');
    bytes[bytes.length - 20] ^= 1;
    expect(() => openSecret(bytes.toString('base64'), key.keyId, key)).toThrow('does not open');
    expect(() => openSecret('AQID', key.keyId, key)).toThrow('malformed');
  });
});

describe('resolveSecret', () => {
  afterEach(() => {
    delete process.env.CREWFLOOR_SEALED_TEST;
    delete process.env.RUNNER_TOKEN_BACKUP;
  });
  it('opens a sealed connection and names it, not the key, when it cannot', async () => {
    const sealed = await sealSecret(SECRET, key);
    const c = { name: 'Work', credentialRef: null, sealed, keyId: key.keyId };
    expect(resolveSecret(c, key)).toBe(SECRET);
    const wrong = () => resolveSecret(c, other);
    expect(wrong).toThrow('Connection "Work" cannot be read');
    expect(wrong).toThrow('Re-enter the key');
  });
  it('reads env connections as before and never a control-plane variable', () => {
    process.env.CREWFLOOR_SEALED_TEST = 'value';
    expect(resolveSecret({ name: 'Env', credentialRef: 'CREWFLOOR_SEALED_TEST' })).toBe('value');
    expect(() => resolveSecret({ name: 'Env', credentialRef: 'MISSING_ONE' })).toThrow(
      'Connection "Env" is not configured on this host',
    );
    for (const ref of ['RUNNER_TOKEN', 'DATABASE_URL', 'CREWFLOOR_RUNNER_KEY'])
      expect(() => resolveSecret({ name: 'Plane', credentialRef: ref })).toThrow('not configured');
  });
  it('gives a provider child a sealed key under its own variable only', async () => {
    const sealed = await sealSecret(SECRET, key);
    process.env.CREWFLOOR_RUNNER_KEY = fs.readFileSync(path.join(dir, 'a', 'runner-key'), 'utf8');
    try {
      const env = providerEnvironment('claude', {
        name: 'Sealed',
        kind: 'anthropic_key',
        credentialRef: null,
        sealed,
        keyId: key.keyId,
        baseUrl: null,
      });
      expect(env.ANTHROPIC_API_KEY).toBe(SECRET);
      expect(env.CREWFLOOR_RUNNER_KEY).toBeUndefined();
    } finally {
      delete process.env.CREWFLOOR_RUNNER_KEY;
    }
  });
});

describe('connectionSchema', () => {
  const base = { name: 'K', kind: 'anthropic_key' };
  it('accepts a sealed connection without a variable and refuses mixed or plaintext input', async () => {
    const sealedSecret = await sealSecret(SECRET, key);
    const ok = { ...base, credentialSource: 'sealed', sealedSecret, keyId: key.keyId };
    expect(connectionSchema.parse(ok).credentialRef).toBeNull();
    expect(connectionSchema.safeParse({ ...ok, credentialRef: 'X_KEY' }).success).toBe(false);
    expect(connectionSchema.safeParse({ ...ok, sealedSecret: SECRET }).success).toBe(false);
    expect(connectionSchema.safeParse({ ...ok, sealedSecret: null }).success).toBe(false);
    expect(
      connectionSchema.safeParse({ ...base, credentialRef: 'X_KEY', sealedSecret }).success,
    ).toBe(false);
  });
  it('keeps env connections and refuses control-plane variables', () => {
    expect(connectionSchema.parse({ ...base, credentialRef: 'X_KEY' }).credentialSource).toBe(
      'env',
    );
    for (const ref of ['RUNNER_TOKEN', 'CREWFLOOR_TOKEN', 'CREWFLOOR_RUNNER_KEY'])
      expect(connectionSchema.safeParse({ ...base, credentialRef: ref }).success).toBe(false);
  });
});
