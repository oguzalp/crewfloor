import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { mcpServerSchema } from '../packages/shared/src/index';
import { checkMcp } from '../apps/runner/src/mcp-health';

const fixture = fileURLToPath(new URL('./fixtures/mcp-server.mjs', import.meta.url));
const stdio = (patch: Record<string, unknown> = {}) =>
  mcpServerSchema.parse({
    name: 'fixture',
    command: process.execPath,
    args: [fixture],
    envRefs: { FIXTURE_TOKEN: 'CREWFLOOR_TEST_MCP_TOKEN' },
    ...patch,
  });

describe('MCP health check', () => {
  beforeAll(() => {
    process.env.CREWFLOOR_TEST_MCP_TOKEN = 'fixture-secret-value';
  });
  afterAll(() => {
    delete process.env.CREWFLOOR_TEST_MCP_TOKEN;
  });

  it('lists the tools of a stdio server, with the env ref resolved on the host', async () => {
    expect(await checkMcp(stdio())).toEqual({ health: 'ok', tools: ['echo'], error: null });
  });

  it('names a missing ref before spawning anything', async () => {
    const result = await checkMcp(
      stdio({ command: '/nonexistent/server', envRefs: { TOKEN: 'CREWFLOOR_MISSING_REF' } }),
    );
    expect(result).toEqual({
      health: 'error',
      tools: null,
      error: 'Environment variable CREWFLOOR_MISSING_REF is not set on this host',
    });
  });

  it('times out on a server that never answers', async () => {
    const silent = stdio({ args: ['-e', 'setInterval(() => {}, 1000)'] });
    const result = await checkMcp(silent, 300);
    expect(result).toMatchObject({ health: 'error', tools: null });
    expect(result.error).toContain('No answer within 0.3 s');
  });

  it('reports an unreachable URL and keeps resolved secrets out of the error', async () => {
    process.env.CREWFLOOR_TEST_BEARER = 'bearer-secret-value-123';
    const result = await checkMcp(
      mcpServerSchema.parse({
        name: 'remote',
        transport: 'http',
        url: 'http://127.0.0.1:9/mcp',
        bearerTokenRef: 'CREWFLOOR_TEST_BEARER',
      }),
    );
    delete process.env.CREWFLOOR_TEST_BEARER;
    expect(result.health).toBe('error');
    expect(result.error).toBeTruthy();
    expect(result.error).not.toContain('bearer-secret-value-123');
  });

  it('keeps one failing server from affecting another checked at the same time', async () => {
    const [broken, healthy] = await Promise.all([
      checkMcp(stdio({ command: '/nonexistent/server', envRefs: {} })),
      checkMcp(stdio()),
    ]);
    expect(broken.health).toBe('error');
    expect(healthy).toEqual({ health: 'ok', tools: ['echo'], error: null });
  });
});
