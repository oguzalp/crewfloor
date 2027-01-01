import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { redact, type McpHealthResult, type RunMcpServer } from '@crewfloor/shared';

/** One MCP client transport per registry server, built the same way for health checks and runs. */
export function mcpTransport(
  server: Pick<RunMcpServer, 'transport' | 'url' | 'command' | 'args' | 'cwd'>,
  env: Record<string, string>,
  headers: Record<string, string>,
) {
  return server.transport === 'http'
    ? new StreamableHTTPClientTransport(new URL(server.url!), { requestInit: { headers } })
    : // The SDK adds only a safe default env (PATH, HOME…), never the runner's own secrets.
      new StdioClientTransport({
        command: server.command!,
        args: server.args,
        env,
        ...(server.cwd ? { cwd: server.cwd } : {}),
        stderr: 'ignore',
      });
}

/**
 * Connects to one registry server with the official MCP client, runs `initialize` and
 * `tools/list`, and always resolves: a failure becomes `health = error` with a redacted message,
 * so one server never affects another. Refs are resolved here, on the host.
 */
export async function checkMcp(
  server: Omit<RunMcpServer, 'tools' | 'signIn'>,
  timeoutMs = 15000,
): Promise<McpHealthResult> {
  const secrets: string[] = [];
  const resolve = (ref: string) => {
    const value = process.env[ref];
    if (!value) throw new Error(`Environment variable ${ref} is not set on this host`);
    secrets.push(value);
    return value;
  };
  const resolveAll = (refs: Record<string, string>) =>
    Object.fromEntries(Object.entries(refs).map(([name, ref]) => [name, resolve(ref)]));
  const client = new Client({ name: 'crewfloor-health-check', version: '1' });
  let timer: NodeJS.Timeout | undefined;
  try {
    // Refs are resolved before anything is spawned or fetched, so a missing one is named first.
    const env = resolveAll(server.envRefs);
    const headers = resolveAll(server.headerRefs);
    if (server.bearerTokenRef) headers.Authorization = `Bearer ${resolve(server.bearerTokenRef)}`;
    if (server.relayToken) {
      secrets.push(server.relayToken);
      headers.Authorization = `Bearer ${server.relayToken}`;
    }
    const transport = mcpTransport(server, env, headers);
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`No answer within ${timeoutMs / 1000} s`)),
        timeoutMs,
      );
    });
    const listTools = async () => {
      await client.connect(transport);
      const tools: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined);
        tools.push(...page.tools.map((t) => t.name));
        cursor = page.nextCursor;
      } while (cursor && tools.length < 1000);
      return tools.slice(0, 1000);
    };
    return { health: 'ok', tools: await Promise.race([listTools(), timeout]), error: null };
  } catch (e) {
    let message = e instanceof Error ? e.message : String(e);
    for (const secret of secrets) message = message.split(secret).join('[REDACTED]');
    return { health: 'error', tools: null, error: redact(message).slice(0, 1000) };
  } finally {
    clearTimeout(timer);
    await client.close().catch(() => {});
  }
}
