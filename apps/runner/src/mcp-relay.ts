import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  MCP_APPS,
  mcpAppProvider,
  redact,
  type McpHealthResult,
  type McpServerInput,
  type McpSignIn,
  type RunMcpServer,
} from '@crewfloor/shared';
import { checkMcp } from './mcp-health.js';
import { mcpAppAccess } from './oauth.js';
import { safeJson } from './tracker-http.js';

/**
 * #174: signed-in MCP apps. An agent talks to this loopback server with a secret of its own run; the
 * relay adds the app's token, fresh on every request, and passes the answer on as it streams. The
 * app's address comes from `MCP_APPS` and the sealed sign-in, never from the request or the stored
 * server.
 */
type Route = {
  name: string;
  signIn: McpSignIn;
  tools: string[] | null;
  request: typeof fetch;
  ended: AbortController;
};
const routes = new Map<string, Route>();

const MAX_BODY = 50 * 1024 * 1024;
const REQUEST_HEADERS = [
  'accept',
  'content-type',
  'last-event-id',
  'mcp-protocol-version',
  'mcp-session-id',
];
const RESPONSE_HEADERS = ['content-type', 'mcp-session-id', 'retry-after'];

const answer = (res: http.ServerResponse, status: number, body: unknown) =>
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
const refuse = (res: http.ServerResponse, status: number, message: string) =>
  answer(res, status, { jsonrpc: '2.0', id: null, error: { code: -32000, message } });

async function readBody(req: http.IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

type Message = { id?: unknown; method?: unknown; params?: { name?: unknown } } | null;
/** The first tool call outside the grant: a shell could call the relay without the agent's gate. */
function ungranted(body: unknown, tools: string[] | null) {
  if (!tools) return undefined;
  const messages = (Array.isArray(body) ? body : [body]) as Message[];
  return messages.find(
    (m) => m?.method === 'tools/call' && !tools.includes(m.params?.name as string),
  );
}

async function relay(req: http.IncomingMessage, res: http.ServerResponse) {
  const secret = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
  const route = secret ? routes.get(secret) : undefined;
  // 403, not 401: a client answers 401 by looking for a sign-in of its own.
  if (!route) return refuse(res, 403, 'This run has no access to the app, or it has ended');
  const { label } = MCP_APPS[route.signIn.app];
  if (!['GET', 'POST', 'DELETE'].includes(req.method ?? ''))
    return refuse(res, 405, 'Method not allowed');

  let body: string | undefined;
  if (req.method === 'POST') {
    const text = await readBody(req);
    if (text === null) return refuse(res, 413, 'The request is too large');
    const json = safeJson(text);
    if (json === undefined) return refuse(res, 400, 'The request is not JSON');
    const call = ungranted(json, route.tools);
    if (call)
      return answer(res, 200, {
        jsonrpc: '2.0',
        id: call.id ?? null,
        error: { code: -32602, message: `Tool not granted to this agent: ${call.params?.name}` },
      });
    // What was checked is what is sent, whatever a second parser would make of the original.
    body = JSON.stringify(json);
  }

  const gone = new AbortController();
  res.on('close', () => gone.abort());
  const headers = new Headers({ 'User-Agent': 'crewfloor' });
  for (const name of REQUEST_HEADERS) {
    const value = req.headers[name];
    if (typeof value === 'string') headers.set(name, value);
  }
  const access = (refused?: string) =>
    mcpAppAccess(route.name, route.signIn, route.request, refused);
  const send = ({ url, token }: Awaited<ReturnType<typeof access>>) => {
    headers.set('Authorization', `Bearer ${token}`);
    return route.request(url, {
      method: req.method,
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.any([gone.signal, route.ended.signal]),
    });
  };
  const first = await access();
  let response = await send(first);
  if (response.status === 401 && mcpAppProvider(route.signIn.app)) {
    // A refused request was not carried out, so it can be sent once more with a new token.
    const renewed = await access(first.token).catch(() => null);
    if (renewed) {
      await response.body?.cancel();
      response = await send(renewed);
    }
  }
  if (response.status === 401 || (response.status >= 300 && response.status < 400)) {
    await response.body?.cancel();
    return refuse(
      res,
      502,
      response.status === 401
        ? `${label} no longer accepts this sign-in: connect "${route.name}" again on Apps (MCP)`
        : `${label} answered with a redirect, which is not followed`,
    );
  }
  res.writeHead(
    response.status,
    Object.fromEntries(
      RESPONSE_HEADERS.flatMap((name) => {
        const value = response.headers.get(name);
        return value ? [[name, value]] : [];
      }),
    ),
  );
  // An event stream may stay silent for long: its client must see that it opened.
  res.flushHeaders();
  if (!response.body) return void res.end();
  await pipeline(Readable.fromWeb(response.body as any), res);
}

let address: Promise<string> | undefined;
/** The relay's address on this host; it starts with the first app. */
function listen() {
  return (address ??= new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      relay(req, res).catch((e: unknown) => {
        // After the headers the answer can only be cut short.
        if (res.headersSent) return void res.destroy();
        refuse(res, 502, redact(e instanceof Error ? e.message : String(e)).slice(0, 500));
      });
    });
    server.once('error', (e) => {
      address = undefined;
      reject(e);
    });
    server.listen(0, '127.0.0.1', () => {
      server.unref();
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
    });
  }));
}

/**
 * Swaps each app among a run's servers for the relay. Fails like a missing host variable does when a
 * sign-in cannot be used, so the run says so before any provider call. `close` ends the access.
 */
export async function openMcpApps(servers: RunMcpServer[], request: typeof fetch = fetch) {
  const opened: string[] = [];
  const close = () => {
    for (const secret of opened) {
      routes.get(secret)?.ended.abort();
      routes.delete(secret);
    }
  };
  try {
    const swapped: RunMcpServer[] = [];
    for (const { signIn, ...server } of servers) {
      if (!signIn) {
        swapped.push(server);
        continue;
      }
      await mcpAppAccess(server.name, signIn, request);
      const url = await listen();
      const relayToken = randomBytes(32).toString('base64url');
      const { name, tools } = server;
      routes.set(relayToken, { name, signIn, tools, request, ended: new AbortController() });
      opened.push(relayToken);
      swapped.push({ ...server, url, relayToken });
    }
    return { servers: swapped, close };
  } catch (e) {
    close();
    throw e;
  }
}

/** **Check** for an app: the same path a run takes. */
export async function checkMcpApp(
  server: McpServerInput,
  signIn: McpSignIn,
  request: typeof fetch = fetch,
): Promise<McpHealthResult> {
  try {
    const { servers, close } = await openMcpApps([{ ...server, tools: null, signIn }], request);
    return await checkMcp(servers[0]).finally(close);
  } catch (e) {
    const message = redact(e instanceof Error ? e.message : String(e));
    return { health: 'error', tools: null, error: message.slice(0, 1000) };
  }
}
