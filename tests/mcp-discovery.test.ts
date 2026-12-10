import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mcpCatalogSchema } from '../packages/shared/src/index';
import { discoverMcp } from '../apps/runner/src/mcp';

const LITERAL = 'ghp_literalSecretValue1234567890';
let home: string, roots: string[], files: { claude: string; codex: string };
const write = async (file: string, text: string) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};

beforeAll(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-mcp-'));
  const projects = path.join(home, 'Projects');
  roots = [projects];
  files = { claude: path.join(home, '.claude.json'), codex: path.join(home, '.codex/config.toml') };
  await write(
    files.claude,
    JSON.stringify({
      mcpServers: {
        GitHub: {
          command: 'npx',
          args: ['-y', '@modelcontextprotocol/server-github'],
          env: { GITHUB_PERSONAL_ACCESS_TOKEN: LITERAL, LOG_LEVEL: '${MCP_LOG_LEVEL:-info}' },
        },
        remote: {
          type: 'http',
          url: 'https://mcp.example.com/mcp',
          headers: { Authorization: 'Bearer ${REMOTE_TOKEN}', 'X-Team': '${TEAM_ID}' },
        },
        legacy: { type: 'sse', url: 'https://old.example.com/sse' },
      },
      projects: {
        [path.join(projects, 'app')]: {
          mcpServers: { local: { command: 'node', args: ['x.js'] } },
        },
        '/elsewhere/app': { mcpServers: { outside: { command: 'node' } } },
      },
    }),
  );
  await write(
    path.join(projects, 'app/.mcp.json'),
    JSON.stringify({
      mcpServers: { shared: { command: 'node', args: [`--token=${LITERAL}`] } },
    }),
  );
  await write(
    files.codex,
    `model = "gpt-5"
[mcp_servers.docs]
command = "docs-mcp"
env_vars = ["DOCS_KEY"]
[mcp_servers.docs.env]
DOCS_SECRET = "${LITERAL}"
[mcp_servers.linear]
url = "https://mcp.linear.app/mcp"
bearer_token_env_var = "LINEAR_TOKEN"
env_http_headers = { "X-Org" = "LINEAR_ORG" }
`,
  );
});
afterAll(() => fs.rm(home, { recursive: true, force: true }));

describe('MCP discovery', () => {
  it('lists Claude user, local and project servers plus Codex servers, refs only', async () => {
    const catalog = await discoverMcp(roots, files);
    mcpCatalogSchema.parse(catalog);
    const byName = Object.fromEntries(catalog.servers.map((x) => [x.server.name, x]));
    expect(Object.keys(byName).sort()).toEqual(
      ['docs', 'github', 'linear', 'local', 'remote', 'shared'].sort(),
    );
    expect(byName.github).toMatchObject({
      source: 'claude-user',
      needsReview: true,
      server: {
        transport: 'stdio',
        command: 'npx',
        envRefs: {
          GITHUB_PERSONAL_ACCESS_TOKEN: 'GITHUB_PERSONAL_ACCESS_TOKEN',
          LOG_LEVEL: 'MCP_LOG_LEVEL',
        },
      },
    });
    expect(byName.remote).toMatchObject({
      needsReview: false,
      server: {
        transport: 'http',
        url: 'https://mcp.example.com/mcp',
        headerRefs: { 'X-Team': 'TEAM_ID' },
        bearerTokenRef: 'REMOTE_TOKEN',
      },
    });
    expect(byName.local).toMatchObject({
      source: 'claude-project',
      origin: path.join(roots[0], 'app'),
    });
    expect(byName.shared).toMatchObject({ source: 'claude-project', needsReview: true });
    expect(byName.docs).toMatchObject({
      source: 'codex-user',
      needsReview: true,
      server: { envRefs: { DOCS_KEY: 'DOCS_KEY', DOCS_SECRET: 'DOCS_SECRET' } },
    });
    expect(byName.linear).toMatchObject({
      needsReview: false,
      server: { bearerTokenRef: 'LINEAR_TOKEN', headerRefs: { 'X-Org': 'LINEAR_ORG' } },
    });
    expect(catalog.errors).toEqual([expect.stringContaining('Skipped legacy')]);
  });

  it('never carries a literal secret value', async () => {
    const text = JSON.stringify(await discoverMcp(roots, files));
    expect(text).not.toContain(LITERAL);
    expect(text).not.toContain('/elsewhere');
  });

  it('reports an unreadable config without its content and keeps the other sources', async () => {
    const broken = path.join(home, 'broken.json');
    await write(broken, `{"mcpServers": ${LITERAL}`);
    const catalog = await discoverMcp(roots, { ...files, claude: broken });
    expect(catalog.errors[0]).toBe(`${broken}: invalid file`);
    expect(catalog.servers.map((x) => x.server.name).sort()).toEqual(['docs', 'linear', 'shared']);
    expect(JSON.stringify(catalog)).not.toContain(LITERAL);
  });

  it('finds nothing and reports nothing when no config exists', async () => {
    const none = path.join(home, 'missing');
    expect(
      await discoverMcp([none], { claude: path.join(none, 'a.json'), codex: path.join(none, 'b') }),
    ).toEqual({ servers: [], errors: [] });
  });
});
