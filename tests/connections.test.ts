import { describe, it, expect } from 'vitest';
import { connectionState } from '../apps/web/components/shell/lib/format';

const key = { kind: 'anthropic_key', credentialRef: 'MY_KEY' };

describe('connectionState', () => {
  it('labels local sign-in kinds without looking at the runner', () => {
    expect(connectionState({ kind: 'codex_local_login', credentialRef: null }, undefined)).toBe(
      'local',
    );
  });
  it('maps the reported value of the ref', () => {
    expect(connectionState(key, { connections: { MY_KEY: true } })).toBe('configured');
    expect(connectionState(key, { connections: { MY_KEY: false } })).toBe('missing');
  });
  it('is unknown when the ref is not reported or no runner was seen', () => {
    expect(connectionState(key, { connections: { OTHER: false } })).toBe('unknown');
    expect(connectionState(key, {})).toBe('unknown');
    expect(connectionState(key, undefined)).toBe('unknown');
  });
});

describe('connectionState for sealed keys', () => {
  const sealed = { kind: 'github_token', credentialRef: null, keyId: '0123456789abcdef' };
  it('is configured while the runner reports the same key id, re-enter key otherwise', () => {
    expect(connectionState(sealed, { sealKey: { keyId: '0123456789abcdef' } })).toBe('configured');
    expect(connectionState(sealed, { sealKey: { keyId: 'fedcba9876543210' } })).toBe('rekey');
    expect(connectionState(sealed, {})).toBe('unknown');
  });
});
