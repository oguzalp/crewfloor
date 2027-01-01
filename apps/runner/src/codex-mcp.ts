import { z } from 'zod';
import type { RunMcpServer } from '@crewfloor/shared';
import { mcpServerEnvironment, providerEnvironment, type ResolvedMcpServer } from './config.js';
import { codexConfiguredServers } from './mcp.js';

// `-c` values are parsed as TOML; JSON strings and string arrays are valid TOML values.
const toml = (value: string | string[]) => JSON.stringify(value);
const inlineTable = (entries: Record<string, string>) =>
  `{${Object.entries(entries)
    .map(([key, value]) => `${toml(key)}=${toml(value)}`)
    .join(',')}}`;
// Codex splits `-c` paths on dots, so only bare TOML keys can be addressed.
const bareKey = /^[A-Za-z0-9_-]+$/;

/**
 * Spawn-time `-c` overrides and child env for a Codex agent run: granted servers are defined from
 * the registry, every other server in the user's config.toml is switched off. Env values reach a
 * server by name through `env_vars`, so no value appears on argv. Missing refs throw before spawn.
 */
export async function codexMcpLaunch(servers: RunMcpServer[]) {
  const env = providerEnvironment('codex');
  const args: string[] = [];
  const set = (server: string, key: string, value: string) =>
    args.push('-c', `mcp_servers.${server}.${key}=${value}`);
  for (const [i, s] of mcpServerEnvironment(servers).entries()) {
    set(s.name, 'enabled', 'true');
    if (s.transport === 'http') {
      set(s.name, 'url', toml(s.url!));
      if (s.relayToken) {
        // #174: valid for this run and its granted tools only; the app's own token never gets here.
        const name = `CREWFLOOR_MCP_APP_${i}`;
        env[name] = s.relayToken;
        set(s.name, 'bearer_token_env_var', toml(name));
      } else if (s.bearerTokenRef) set(s.name, 'bearer_token_env_var', toml(s.bearerTokenRef));
      if (Object.keys(s.headerRefs).length)
        set(s.name, 'env_http_headers', inlineTable(s.headerRefs));
    } else {
      set(s.name, 'command', toml(s.command!));
      set(s.name, 'args', toml(s.args));
      for (const [name, value] of Object.entries(s.env)) {
        if (env[name] !== undefined && env[name] !== value)
          throw new Error(
            `MCP server "${s.name}" sets ${name}, which already has another value on this host`,
          );
        env[name] = value;
      }
      set(s.name, 'env_vars', toml(Object.keys(s.env)));
    }
    if (s.cwd) set(s.name, 'cwd', toml(s.cwd));
    // #285: Codex then asks before every call, and Crewfloor answers (`codexToolRequest`).
    if (s.askEachCall) {
      set(s.name, 'default_tools_approval_mode', toml('prompt'));
      // Its first start downloads it.
      set(s.name, 'startup_timeout_sec', '60');
    }
    if (s.tools !== null) set(s.name, 'enabled_tools', toml(s.tools));
  }
  const granted = new Set(servers.map((s) => s.name));
  for (const other of await codexConfiguredServers())
    if (!granted.has(other) && bareKey.test(other)) set(other, 'enabled', 'false');
  return { args, env };
}

/**
 * The platform server as a `thread/start` config override: it travels over the app-server's stdin,
 * so the run's tokens reach neither argv nor Codex's env. `approve` skips Codex's own prompt (the
 * API gates the tools); `request_approval` may wait for the inbox, hence the long tool timeout.
 */
export function codexPlatformConfig(p: ResolvedMcpServer) {
  return {
    [`mcp_servers.${p.name}`]: {
      enabled: true,
      command: p.command,
      args: p.args,
      env: p.env,
      default_tools_approval_mode: 'approve',
      tool_timeout_sec: 86_400,
    },
  };
}

const statusPage = z.object({
  data: z.array(
    z.object({
      name: z.string(),
      runtimeStatus: z.string().nullish(),
      tools: z.record(z.string(), z.unknown()).nullish(),
    }),
  ),
  nextCursor: z.string().nullish(),
});
const idle = ['disabled', 'failed', 'cancelled'];

/**
 * Fails closed before `turn/start`: a server Codex loaded from a config the overrides cannot reach
 * (project, managed, plugin) or a tool outside a grant stops the run before the model sees it.
 */
export async function verifyCodexMcp(
  request: (method: string, params: unknown) => Promise<unknown>,
  threadId: string,
  servers: RunMcpServer[],
) {
  let cursor: string | null | undefined;
  for (let page = 0; page < 50; page++) {
    const reply = statusPage.parse(
      await request('mcpServerStatus/list', { threadId, ...(cursor ? { cursor } : {}) }),
    );
    for (const status of reply.data) {
      const tools = Object.keys(status.tools ?? {});
      const grant = servers.find((s) => s.name === status.name);
      if (!grant && (tools.length || !idle.includes(status.runtimeStatus ?? '')))
        throw new Error(
          `Codex loaded MCP server "${status.name}", which is not granted to this agent; disable it in the Codex config`,
        );
      const extra = grant?.tools ? tools.filter((t) => !grant.tools!.includes(t)) : [];
      if (extra.length)
        throw new Error(
          `MCP server "${status.name}" exposes tools not granted to this agent: ${extra.join(', ')}`,
        );
    }
    cursor = reply.nextCursor;
    if (!cursor) return;
  }
  throw new Error('Codex listed too many MCP servers to verify the grants');
}
