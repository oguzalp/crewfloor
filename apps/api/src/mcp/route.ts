import type express from 'express';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { allowedExternalTools } from '@crewfloor/shared/external-mcp';
import { authenticateApiToken } from '../api-tokens.js';
import { UnauthorizedError } from '../errors.js';
import { auditCall, buildMcpServer, type McpToken } from './server.js';

// Stateless: one server per request for both 2026-07-28 and 2025-era (`initialize`) clients.
const handler = createMcpHandler(
  ({ authInfo }) => buildMcpServer(authInfo!.extra!.token as McpToken),
  { legacy: 'stateless' },
);

type Message = { method?: unknown; params?: { name?: unknown; arguments?: unknown } };

/** Audits calls to tools the token may not use; the SDK still answers them as unknown tools. */
async function auditRefused(token: McpToken, body: unknown) {
  const allowed: string[] = allowedExternalTools(token.scopes);
  for (const message of (Array.isArray(body) ? body : [body]) as Message[]) {
    const name = message?.params?.name;
    if (message?.method !== 'tools/call' || (typeof name === 'string' && allowed.includes(name)))
      continue;
    await auditCall(token, String(name).slice(0, 100), message.params?.arguments, 'not_allowed');
  }
}

function toWebRequest(req: express.Request) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers))
    if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
  return new Request(`http://${req.headers.host ?? 'localhost'}${req.originalUrl}`, {
    method: req.method,
    headers,
  });
}

/** `/mcp`: a personal token (#177) only; the browser cookie and the runner token do not count. */
export async function mcpRoute(req: express.Request, res: express.Response) {
  const bearer = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
  let row;
  try {
    row = await authenticateApiToken(bearer);
  } catch (e) {
    if (!(e instanceof UnauthorizedError)) throw e;
    res.setHeader('WWW-Authenticate', 'Bearer');
    return res.status(401).json({ error: 'A valid Crewfloor API token is required' });
  }
  // A viewer's token keeps only `read`, whatever scopes it was created with (#66).
  const scopes = row.role === 'viewer' ? row.scopes.filter((x) => x === 'read') : row.scopes;
  const token: McpToken = { id: row.id, name: row.name, scopes, userId: row.userId };
  if (req.method === 'POST') await auditRefused(token, req.body);
  const response = await handler.fetch(toWebRequest(req), {
    authInfo: { token: row.prefix, clientId: row.id, scopes, extra: { token } },
    ...(req.method === 'POST' && { parsedBody: req.body }),
  });
  res.status(response.status);
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.send(Buffer.from(await response.arrayBuffer()));
}
