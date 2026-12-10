import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { z } from 'zod';
import { mcpServerSchema, redact, type McpCatalog, type McpCatalogEntry } from '@crewfloor/shared';

/**
 * Discovery of MCP servers in Claude Code and Codex host configs. Secret rule: a literal env or
 * header value never leaves this module; it becomes a host-variable ref and the entry is flagged
 * `needsReview`. Scopes: https://code.claude.com/docs/en/mcp; Codex keys:
 * https://www.usecarly.com/blog/codex-mcp-servers.
 */
export function mcpConfigFiles() {
  return {
    claude: path.join(process.env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json'),
    codex: path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'config.toml'),
  };
}

const strings = z.array(z.string()).default([]);
const values = z.record(z.string(), z.unknown()).default({});
const claudeEntry = z.object({
  type: z.string().optional(),
  command: z.string().optional(),
  args: strings,
  env: values,
  url: z.string().optional(),
  headers: values,
});
const codexEntry = z.object({
  command: z.string().optional(),
  args: strings,
  env: values,
  env_vars: strings,
  url: z.string().optional(),
  bearer_token_env_var: z.string().optional(),
  http_headers: values,
  env_http_headers: z.record(z.string(), z.string()).default({}),
});

/** A host env var name; anything else is turned into one and must be reviewed. */
const toRef = (name: string) => {
  const ref = name.toUpperCase().replace(/[^A-Z0-9_]/g, '_');
  return (/^[A-Z]/.test(ref) ? ref : `V_${ref}`).slice(0, 64);
};
// `${VAR}` or `${VAR:-default}`: Claude Code's expansion syntax.
const expansion = (value: unknown) =>
  typeof value === 'string'
    ? /^\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-[^}]*)?\}$/.exec(value)?.[1]
    : undefined;

class Mapping {
  needsReview = false;
  ref(name: string, referenced?: string) {
    const ref = toRef(referenced ?? name);
    if (!referenced || ref !== referenced) this.needsReview = true;
    return ref;
  }
  refs(entries: Record<string, unknown>) {
    return Object.fromEntries(
      Object.entries(entries).map(([k, v]) => [k, this.ref(k, expansion(v))]),
    );
  }
  clean(value: string) {
    const safe: string = redact(value);
    if (safe !== value) this.needsReview = true;
    return safe;
  }
}

function fromClaude(raw: unknown, m: Mapping) {
  const e = claudeEntry.parse(raw);
  if (e.type === 'sse') throw new Error('SSE transport is not supported; use HTTP');
  const headers = { ...e.headers };
  const authKey = Object.keys(headers).find((k) => k.toLowerCase() === 'authorization');
  const auth = authKey ? headers[authKey] : undefined;
  // `Authorization: Bearer ${VAR}` is the registry's bearer ref; any other value is a header ref.
  const bearer = expansion(
    typeof auth === 'string' ? /^Bearer\s+(.+)$/i.exec(auth)?.[1] : undefined,
  );
  if (authKey && bearer) delete headers[authKey];
  const http = e.type === 'http' || (!e.command && !!e.url);
  return {
    transport: http ? 'http' : 'stdio',
    command: http ? null : (e.command ?? null),
    args: http ? [] : e.args.map((x) => m.clean(x)),
    url: http && e.url ? m.clean(e.url) : null,
    envRefs: http ? {} : m.refs(e.env),
    headerRefs: http ? m.refs(headers) : {},
    bearerTokenRef: http && bearer ? m.ref('', bearer) : null,
  };
}

function fromCodex(raw: unknown, m: Mapping) {
  const e = codexEntry.parse(raw);
  const http = !e.command && !!e.url;
  const passThrough = Object.fromEntries(e.env_vars.map((name) => [name, m.ref(name, name)]));
  const headerRefs = Object.fromEntries(
    Object.entries(e.env_http_headers).map(([h, ref]) => [h, m.ref(h, ref)]),
  );
  return {
    transport: http ? 'http' : 'stdio',
    command: http ? null : (e.command ?? null),
    args: http ? [] : e.args.map((x) => m.clean(x)),
    url: http && e.url ? m.clean(e.url) : null,
    envRefs: http ? {} : { ...m.refs(e.env), ...passThrough },
    headerRefs: http ? { ...m.refs(e.http_headers), ...headerRefs } : {},
    bearerTokenRef: http && e.bearer_token_env_var ? m.ref('', e.bearer_token_env_var) : null,
  };
}

type Source = McpCatalogEntry['source'];
type Found = { source: Source; origin: string; servers: unknown; codex?: boolean };
const serverName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/_{2,}/g, '_')
    .replace(/^[^a-z0-9]+/, '')
    .slice(0, 64);

async function read(file: string, toml = false): Promise<any> {
  try {
    const text = await fs.readFile(file, 'utf8');
    return toml ? parseToml(text) : JSON.parse(text);
  } catch (e: any) {
    if (e.code === 'ENOENT') return undefined;
    // Parser messages quote file content, which may hold a secret: name the failure only and
    // drop the cause so nothing downstream can log it.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(e.code ?? 'invalid file');
  }
}
/** Server names in the user's Codex config.toml, so a run can switch off the ungranted ones. */
export async function codexConfiguredServers(file = mcpConfigFiles().codex) {
  const config = await read(file, true);
  const servers = config?.mcp_servers;
  return servers && typeof servers === 'object' ? Object.keys(servers) : [];
}
const under = (dir: string, roots: string[]) =>
  roots.some((root) => dir === root || dir.startsWith(root + path.sep));

async function projectDirs(roots: string[]) {
  const dirs: string[] = [];
  for (const root of roots) {
    dirs.push(root);
    const children = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
    for (const child of children) if (child.isDirectory()) dirs.push(path.join(root, child.name));
  }
  return dirs;
}

async function sources(
  roots: string[],
  files: ReturnType<typeof mcpConfigFiles>,
  errors: string[],
) {
  const found: Found[] = [];
  const attempt = async (label: string, work: () => Promise<void>) =>
    work().catch((e: Error) => void errors.push(redact(`${label}: ${e.message}`)));
  await attempt(files.claude, async () => {
    const claude = await read(files.claude);
    if (!claude) return;
    found.push({ source: 'claude-user', origin: files.claude, servers: claude.mcpServers });
    for (const [dir, project] of Object.entries<any>(claude.projects ?? {}))
      if (under(dir, roots))
        found.push({ source: 'claude-project', origin: dir, servers: project?.mcpServers });
  });
  for (const dir of await projectDirs(roots)) {
    const file = path.join(dir, '.mcp.json');
    await attempt(file, async () => {
      const project = await read(file);
      if (project)
        found.push({ source: 'claude-project', origin: dir, servers: project.mcpServers });
    });
  }
  await attempt(files.codex, async () => {
    const codex = await read(files.codex, true);
    if (codex)
      found.push({
        source: 'codex-user',
        origin: files.codex,
        servers: codex.mcp_servers,
        codex: true,
      });
  });
  return found;
}

/** Every server in the host configs, as registry entries holding refs only. */
export async function discoverMcp(roots: string[], files = mcpConfigFiles()): Promise<McpCatalog> {
  const errors: string[] = [];
  const servers: McpCatalogEntry[] = [];
  for (const { source, origin, servers: entries, codex } of await sources(roots, files, errors))
    for (const [name, raw] of Object.entries(
      entries && typeof entries === 'object' ? entries : {},
    )) {
      try {
        const m = new Mapping();
        const fields = codex ? fromCodex(raw, m) : fromClaude(raw, m);
        const server = mcpServerSchema.parse({ name: serverName(name), ...fields });
        servers.push({
          key: `${source}:${origin}:${name}`,
          source,
          origin,
          needsReview: m.needsReview,
          server,
        });
      } catch (e) {
        const reason =
          e instanceof z.ZodError
            ? e.issues.map((x) => x.message).join('; ')
            : (e as Error).message;
        errors.push(redact(`Skipped ${name} in ${origin}: ${reason}`).slice(0, 1000));
      }
    }
  return { servers: servers.slice(0, 500), errors: errors.slice(0, 50) };
}
