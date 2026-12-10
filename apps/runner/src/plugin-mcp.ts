import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { redact, type RunPlugin } from '@crewfloor/shared';
import { controlPlaneSecrets } from './config.js';
import { inside, pluginsRoot, readJson, record } from './plugins.js';

/**
 * MCP servers that loaded plugins declare (#159). Strict MCP mode ignores them, so the runner
 * passes them in the run's own config under Claude Code's native key `plugin_<plugin>_<server>`.
 * Shapes and variables: https://code.claude.com/docs/en/plugins-reference (`mcpServers`).
 */
const serverSchema = z.object({
  type: z.enum(['stdio', 'http', 'sse']).optional(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  url: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
});

/** Root `.mcp.json`, then the manifest's files and inline maps; a later name wins. */
async function declaredServers(dir: string) {
  const manifest = record(await readJson(path.join(dir, '.claude-plugin', 'plugin.json')));
  const servers: Record<string, unknown> = {};
  const unsupported: [string, string][] = [];
  const add = (value: unknown) => {
    const config = record(value);
    Object.assign(servers, 'mcpServers' in config ? record(config.mcpServers) : config);
  };
  add(await readJson(path.join(dir, '.mcp.json')));
  const declared = manifest.mcpServers;
  for (const item of Array.isArray(declared) ? declared : [declared]) {
    if (typeof item !== 'string') add(item);
    else if (!item.endsWith('.json')) unsupported.push([item, 'MCP bundles are not supported']);
    else {
      const file = inside(dir, item);
      if (file) add(await readJson(file));
      else unsupported.push([item, 'the file is outside the plugin']);
    }
  }
  return { servers, unsupported };
}

/** Expands `${CLAUDE_PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_DATA}`, `${VAR}`, `${VAR:-default}`. */
function substitute(value: string, root: string, data: string) {
  return value.replace(/\$\{([^}]*)\}/g, (_, expr: string) => {
    if (expr === 'CLAUDE_PLUGIN_ROOT') return root;
    if (expr === 'CLAUDE_PLUGIN_DATA') return data;
    if (expr.startsWith('user_config.'))
      throw new Error('it needs plugin user configuration (${user_config.*})');
    const at = expr.indexOf(':-');
    const name = at < 0 ? expr : expr.slice(0, at);
    const fallback = at < 0 ? undefined : expr.slice(at + 2);
    if (controlPlaneSecrets.includes(name))
      throw new Error(`${name} is a Crewfloor secret and is never passed to plugins`);
    const found = /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? process.env[name] : undefined;
    if (found !== undefined && (found !== '' || fallback === undefined)) return found;
    if (fallback !== undefined) return fallback;
    throw new Error(`variable ${name} is not set on this host`);
  });
}

function serverConfig(raw: unknown, sub: (v: string) => string): McpServerConfig {
  const s = serverSchema.parse(raw);
  const map = (m?: Record<string, string>) =>
    m && Object.fromEntries(Object.entries(m).map(([k, v]) => [k, sub(v)]));
  if (s.type === 'http' || s.type === 'sse') {
    if (!s.url) throw new Error('it has no url');
    return { type: s.type, url: sub(s.url), ...(s.headers ? { headers: map(s.headers) } : {}) };
  }
  if (!s.command) throw new Error('it has no command');
  return {
    type: 'stdio',
    command: sub(s.command),
    ...(s.args ? { args: s.args.map(sub) } : {}),
    ...(s.env ? { env: map(s.env) } : {}),
  };
}

/**
 * Servers of the run's loaded plugins, keyed `plugin_<plugin>_<server>`. A server that cannot
 * start (bundle, user config, unknown variable, a name in `taken`) is left out and named in
 * `skipped`; messages name variables, never their values.
 */
export async function pluginMcpServers(
  plugins: RunPlugin[] = [],
  taken: Set<string> = new Set(),
  root = pluginsRoot(),
) {
  const servers: Record<string, McpServerConfig> = {};
  const skipped: string[] = [];
  const skip = (plugin: string, server: string, reason: string) =>
    skipped.push(
      redact(`Plugin ${plugin} MCP server ${server} was not started: ${reason}`).slice(0, 1000),
    );
  for (const plugin of plugins) {
    let declared: Awaited<ReturnType<typeof declaredServers>>;
    try {
      declared = await declaredServers(plugin.path);
    } catch (e) {
      skip(plugin.name, '*', (e as Error).message);
      continue;
    }
    for (const [item, reason] of declared.unsupported) skip(plugin.name, item, reason);
    // The folder Claude Code gives `--plugin-dir` plugins (seen in 2.1.333, not documented).
    const data = path.join(root, 'data', `${plugin.name}-inline`);
    for (const [name, raw] of Object.entries(declared.servers)) {
      const key = `plugin_${plugin.name}_${name}`;
      try {
        if (taken.has(key)) throw new Error('a granted MCP server has the same name');
        const config = serverConfig(raw, (v) => substitute(v, plugin.path, data));
        if (JSON.stringify(raw).includes('${CLAUDE_PLUGIN_DATA}'))
          await fs.mkdir(data, { recursive: true });
        servers[key] = config;
      } catch (e) {
        skip(
          plugin.name,
          name,
          e instanceof z.ZodError ? 'its config is not valid' : (e as Error).message,
        );
      }
    }
  }
  return { servers, skipped };
}
