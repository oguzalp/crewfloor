import { describe, it, expect } from 'vitest';
import {
  defaultScopes,
  mcpUrlFor,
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
    const local = setupSnippets('http://localhost:4311');
    expect(local.claude).toBe(
      'claude mcp add --transport http crewfloor http://localhost:4310/mcp --header "Authorization: Bearer $CREWFLOOR_TOKEN"',
    );
    expect(local.codex).toContain('bearer_token_env_var = "CREWFLOOR_TOKEN"');
    expect(local.codex).toContain('url = "http://localhost:4310/mcp"');
  });
  it("points a hosted instance at its own origin's /mcp", () => {
    expect(mcpUrlFor('http://127.0.0.1:4311')).toBe('http://localhost:4310/mcp');
    expect(mcpUrlFor('https://crewfloor.example.com')).toBe('https://crewfloor.example.com/mcp');
    expect(mcpUrlFor('https://office.example:8443')).toBe('https://office.example:8443/mcp');
    expect(setupSnippets('https://crewfloor.example.com').codex).toContain(
      'url = "https://crewfloor.example.com/mcp"',
    );
  });
});
