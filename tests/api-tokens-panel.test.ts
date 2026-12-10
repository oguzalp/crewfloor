import { describe, it, expect } from 'vitest';
import {
  defaultScopes,
  setupSnippets,
  tokenStatus,
} from '../apps/web/components/settings/api-tokens';

const now = Date.parse('2026-12-03T12:00:00Z');
const past = '2026-12-01T00:00:00Z';
const future = '2027-01-01T00:00:00Z';

describe('tokenStatus', () => {
  it('is active without an expiry, or before it', () => {
    expect(tokenStatus({ expiresAt: null, revokedAt: null }, now)).toBe('active');
    expect(tokenStatus({ expiresAt: future, revokedAt: null }, now)).toBe('active');
  });
  it('is expired after the expiry', () => {
    expect(tokenStatus({ expiresAt: past, revokedAt: null }, now)).toBe('expired');
  });
  it('is revoked even when also expired', () => {
    expect(tokenStatus({ expiresAt: past, revokedAt: past }, now)).toBe('revoked');
  });
});

describe('token setup', () => {
  it('leaves approvals:decide unticked by default', () => {
    expect(defaultScopes).toEqual(['read', 'tasks:write', 'runs:write']);
  });
  it('reads the token from CREWFLOOR_TOKEN, never inlines it', () => {
    expect(setupSnippets.claude).toBe(
      'claude mcp add --transport http crewfloor http://localhost:4310/mcp --header "Authorization: Bearer $CREWFLOOR_TOKEN"',
    );
    expect(setupSnippets.codex).toContain('bearer_token_env_var = "CREWFLOOR_TOKEN"');
    expect(setupSnippets.codex).toContain('url = "http://localhost:4310/mcp"');
  });
});
