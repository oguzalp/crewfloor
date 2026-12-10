// Deterministic stdio MCP server with one tool, for the runner health check tests.
// The SDK lives in the runner's dependencies, so it is resolved from there.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const runner = createRequire(new URL('../../apps/runner/package.json', import.meta.url));
const load = (id) => import(pathToFileURL(runner.resolve(id)).href);
const { McpServer } = await load('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = await load('@modelcontextprotocol/sdk/server/stdio.js');
// The check passes the resolved env ref; failing without it proves it reached the child.
if (process.env.FIXTURE_TOKEN !== 'fixture-secret-value') process.exit(3);
const server = new McpServer({ name: 'fixture', version: '1.0.0' });
server.registerTool('echo', { description: 'Echo the input' }, async () => ({
  content: [{ type: 'text', text: 'ok' }],
}));
await server.connect(new StdioServerTransport());
