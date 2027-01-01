import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { redact, type AdapterContext } from '@crewfloor/shared';
import { denyMcpTool, mcpToolGranted } from './claude-sdk.js';
import type { ResolvedMcpServer } from './config.js';
import { mcpTransport } from './mcp-health.js';
import { safeJson } from './tracker-http.js';

// The first start of an `npx` server downloads it.
const MCP_START_TIMEOUT_MS = 60_000;
const MAX_RESULT_CHARS = 100_000;

export type ToolCall = { id: string; function: { name: string; arguments: string } };
type GrantedTool = { canonical: string; tool: string; client: Client };
export type FunctionTool = {
  type: 'function';
  function: { name: string; description?: string; parameters: unknown };
};

/** Chat Completions function names allow `[A-Za-z0-9_-]{1,64}`; canonical names stay internal. */
function functionName(canonical: string, taken: Map<string, GrantedTool>) {
  const base = canonical.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
  let name = base;
  for (let i = 2; taken.has(name); i++) name = base.slice(0, 64 - `_${i}`.length) + `_${i}`;
  return name;
}

const scrub = (message: string, server: ResolvedMcpServer) => {
  for (const secret of [...Object.values(server.env), ...Object.values(server.headers)])
    message = message.split(secret).join('[REDACTED]');
  return redact(message).split('\n')[0].slice(0, 500);
};

async function listGranted(server: ResolvedMcpServer, client: Client, signal: AbortSignal) {
  const options = { signal, timeout: MCP_START_TIMEOUT_MS };
  await client.connect(mcpTransport(server, server.env, server.headers), options);
  const tools = [];
  let cursor: string | undefined;
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined, options);
    tools.push(...page.tools);
    cursor = page.nextCursor;
  } while (cursor && tools.length < 1000);
  return tools.filter((t) => mcpToolGranted(`mcp__${server.name}__${t.name}`, [server]));
}

/**
 * Connects to every granted server (resolved, see runMcpServers()) before the first model call and
 * offers only granted tools. An unreachable server fails the run, naming it (fail closed, as Codex does).
 */
export async function connectTools(resolved: ResolvedMcpServer[], signal: AbortSignal) {
  const clients: Client[] = [];
  const byFunction = new Map<string, GrantedTool>();
  const definitions: FunctionTool[] = [];
  const close = () => Promise.all(clients.map((c) => c.close().catch(() => {})));
  try {
    for (const server of resolved) {
      const client = new Client({ name: 'crewfloor-openrouter', version: '1' });
      clients.push(client);
      const tools = await listGranted(server, client, signal).catch((e: unknown) => {
        if (signal.aborted) throw e;
        const message = e instanceof Error ? e.message : String(e);
        throw new Error(`MCP server "${server.name}" did not start: ${scrub(message, server)}`);
      });
      for (const tool of tools) {
        const canonical = `mcp__${server.name}__${tool.name}`;
        const name = functionName(canonical, byFunction);
        byFunction.set(name, { canonical, tool: tool.name, client });
        definitions.push({
          type: 'function',
          function: { name, description: tool.description, parameters: tool.inputSchema },
        });
      }
    }
  } catch (e) {
    await close();
    throw e;
  }
  return { definitions, byFunction, close };
}

function resultText(result: Record<string, unknown>) {
  const blocks = Array.isArray(result.content) ? result.content : [];
  const text = blocks
    .map((b: { type?: string; text?: string }) =>
      // #285: a picture would be megabytes of text to the model; the run shows it (`pictures`).
      b.type === 'text' ? b.text : b.type === 'image' ? '[image]' : JSON.stringify(b),
    )
    .join('\n');
  return (result.isError ? `Error: ${text}` : text).slice(0, MAX_RESULT_CHARS);
}

const pictures = (result: Record<string, unknown>) =>
  Array.isArray(result.content) ? result.content.filter((b) => b?.type === 'image') : [];

// The platform tools act only on this run and the API gates them, so they skip the approval.
const PLATFORM_PREFIX = 'mcp__crewfloor__';

/**
 * Runs one model tool call after the grant check and the approval; returns the text fed back and
 * whether it was a recorded platform hand-off (the loop then ends after this turn).
 * A transport failure fails the run: the tool may have acted, so it is never fed back or retried.
 */
export async function runToolCall(
  call: ToolCall,
  byFunction: Map<string, GrantedTool>,
  context: AdapterContext,
) {
  const granted = byFunction.get(call.function.name);
  const name = granted?.canonical ?? call.function.name;
  const parsed = safeJson(call.function.arguments || '{}');
  const args =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  await context.emit('tool', {
    name,
    input: args ?? call.function.arguments,
    id: call.id,
    phase: 'started',
  });
  let result: string;
  let isError = true;
  let images: unknown[] = [];
  if (!granted) {
    await denyMcpTool(context, name);
    result = 'Tool not granted';
  } else if (!args) result = 'Arguments are not valid JSON';
  else if (
    !name.startsWith(PLATFORM_PREFIX) &&
    !(await context.approve({ toolName: name, input: args, toolUseId: call.id }))
  )
    result = 'Denied by the user in Crewfloor';
  else {
    if (context.signal.aborted) throw new Error('Cancelled');
    const answer = await granted.client
      .callTool({ name: granted.tool, arguments: args }, undefined, { signal: context.signal })
      .catch((e: unknown) => {
        if (context.signal.aborted) throw e;
        throw new Error(
          `MCP tool ${name} did not answer; it may have run. Review before retrying.`,
        );
      });
    result = resultText(answer);
    images = pictures(answer);
    isError = !!answer.isError;
  }
  await context.emit('tool', {
    id: call.id,
    result,
    isError,
    phase: 'completed',
    ...(images.length ? { content: images } : {}),
  });
  return { content: result, handedOff: !isError && name === `${PLATFORM_PREFIX}handoff` };
}
