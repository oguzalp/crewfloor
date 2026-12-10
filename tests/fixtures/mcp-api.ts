import { expect } from 'vitest';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { signIn } from '../../scripts/sign-in.mjs';

/** Opt-in like integration.test.ts: needs the dedicated _test database. */
export const mcpTestsEnabled = !!process.env.TEST_DATABASE_URL;
if (mcpTestsEnabled && !new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
  throw new Error('Use a dedicated _test database');

/**
 * Starts the real API process on the test database, so mount order and every auth check are real.
 * `env` overrides the process environment, such as `CREWFLOOR_HOSTED` (#69).
 */
export async function startApiProcess(env: Record<string, string> = {}) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  const { sql } = await import('../../apps/api/src/db');
  await (await import('../../apps/api/src/migrate')).migrate();
  const appToken = randomBytes(24).toString('hex');
  const runnerToken = randomBytes(24).toString('hex');
  const port = 43000 + Math.floor(Math.random() * 2000);
  const base = `http://127.0.0.1:${port}`;
  const api = spawn('node_modules/.bin/tsx', ['src/index.ts'], {
    cwd: new URL('../../apps/api/', import.meta.url).pathname,
    env: {
      ...process.env,
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      APP_TOKEN: appToken,
      RUNNER_TOKEN: runnerToken,
      PORT: String(port),
      API_BIND: '127.0.0.1',
      ...env,
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 100; i++) {
    const up = await fetch(`${base}/api/v1/health`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  const stop = async () => {
    api.kill();
    await (await import('../../apps/api/src/db')).closeDatabase();
  };
  return { sql, base, appToken, runnerToken, stop };
}

/**
 * Starts the real API process (#177), signed in, and returns helpers for its `/mcp` endpoint.
 */
export async function startMcpApi() {
  const { sql, base, appToken, runnerToken, stop } = await startApiProcess();
  const session = await signIn(base, { appToken });
  const { cookie } = session;

  const createToken = async (body: object) => {
    const res = await fetch(`${base}/api/v1/api-tokens`, {
      method: 'POST',
      headers: { ...session, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(201);
    return res.json();
  };
  const connect = async (token: string, mode: 'legacy' | { pin: string }) => {
    const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } });
    const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);
    return client;
  };
  const call = async (client: Client, name: string, args: object = {}) => {
    const result: any = await client.callTool({ name, arguments: args });
    return { isError: !!result.isError, value: JSON.parse(result.content[0].text) };
  };
  /** One raw 2025-era JSON-RPC request; responses come as JSON or as a one-message SSE stream. */
  const raw = async (token: string | null, body: object, headers: object = {}) => {
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2025-06-18',
        ...(token && { authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }),
    });
    const text = await res.text();
    const json = text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)?.[1];
    return { res, body: json ? JSON.parse(json) : text };
  };
  const auditFor = (tokenId: string) =>
    sql`SELECT run_id, data FROM events WHERE type='external' AND data->>'tokenId'=${tokenId}
      ORDER BY cursor`;
  return {
    sql,
    base,
    cookie,
    session,
    runnerToken,
    createToken,
    connect,
    call,
    raw,
    auditFor,
    stop,
  };
}
