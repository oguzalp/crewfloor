import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createPlatformServer,
  HANDOFF_DONE,
  MCP_SDK_TESTED_VERSION,
} from '../apps/runner/src/platform-mcp';
import { platformMcpServer, runnerConfig } from '../apps/runner/src/config';
import type { RunInput } from '../packages/shared/src/index';

// The MCP SDK is a runner dependency, so it is resolved from there.
const sdk = createRequire(new URL('../apps/runner/package.json', import.meta.url));
const { Client } = sdk('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = sdk('@modelcontextprotocol/sdk/inMemory.js');
const { StdioClientTransport } = sdk('@modelcontextprotocol/sdk/client/stdio.js');

const RUN = '11111111-1111-4111-8111-111111111111';
const env = { api: 'http://api.test', runId: RUN, runToken: 'run-t' };
type Reply = { status?: number; body: unknown };

/** A fake API answering each POST with the next reply; records url, headers and body. */
function fakeApi(replies: Reply[]) {
  const calls: { url: string; headers: Record<string, string>; body: any }[] = [];
  const request = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)),
    });
    const next = replies.shift() ?? { body: { ok: true } };
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
  }) as unknown as typeof fetch;
  return { request, calls };
}

async function connect(
  replies: Reply[],
  more: { suggestNotes?: boolean; folder?: string; toolsDir?: string } = {},
  install = vi.fn(async () => {}),
) {
  const api = fakeApi(replies);
  const wait = vi.fn(async () => {});
  const server = createPlatformServer({ ...env, ...more }, { request: api.request, wait, install });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(b);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as any;
    return { text: r.content[0].text as string, isError: !!r.isError };
  };
  return { ...api, wait, install, client, call };
}

describe('platform MCP server tools (fake API)', () => {
  it('lists the nine tools', async () => {
    const { client } = await connect([]);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'add_deliverable',
      'assign_task',
      'comment',
      'handoff',
      'propose_plan',
      'read_task',
      'report_progress',
      'report_tests',
      'request_approval',
    ]);
  });

  const here = { folder: '/work', toolsDir: '/tools' };
  it('installs a missing program only after the user allowed it', async () => {
    const t = await connect([{ body: { decision: null } }, { body: { decision: 'allow' } }], here);
    expect((await t.client.listTools()).tools.map((x) => x.name)).toContain('install_program');
    const reply = await t.call('install_program', { program: 'not-here-mvn' });
    expect(reply).toEqual({
      text: 'Installed not-here-mvn. Run your command again.',
      isError: false,
    });
    expect(t.calls).toHaveLength(2);
    expect(t.calls[0].url).toMatch(/request_approval$/);
    expect(t.calls[0].body.question).toMatch(/^Install not-here-mvn on the runner's machine\?/);
    expect(t.calls[1].body).toEqual(t.calls[0].body);
    expect(t.install).toHaveBeenCalledWith(
      { program: 'not-here-mvn', tool: 'not-here-mvn', version: 'latest' },
      '/tools',
    );
  });
  it('installs nothing without a yes, and asks nothing for a program it cannot install', async () => {
    const t = await connect([{ body: { decision: 'deny' } }], here);
    const no = await t.call('install_program', { program: 'not-here-mvn' });
    expect(no.isError).toBe(true);
    expect(no.text).toMatch(/did not allow/);
    expect((await t.call('install_program', { program: 'a; rm -rf /' })).isError).toBe(true);
    expect((await t.call('install_program', { program: 'sh' })).text).toBe(
      'sh is already installed.',
    );
    expect(t.calls).toHaveLength(1);
    expect(t.install).not.toHaveBeenCalled();
  });

  it('offers suggest_note only when the agent may suggest notes (#191)', async () => {
    const { client, call, calls } = await connect(
      [
        { body: { known: false } },
        { body: { known: true } },
        { status: 409, body: { error: 'A task can suggest at most 3 notes' } },
      ],
      { suggestNotes: true },
    );
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain('suggest_note');
    expect((await call('suggest_note', { text: 'Run db:up', replaces: 1 })).text).toMatch(
      /^Suggested/,
    );
    expect(calls[0].body).toEqual({ text: 'Run db:up', replaces: 1 });
    expect((await call('suggest_note', { text: 'Run db:up' })).text).toMatch(/already have/);
    expect(await call('suggest_note', { text: 'More' })).toMatchObject({
      isError: true,
      text: expect.stringContaining('at most 3 notes'),
    });
  });

  it('maps propose_plan arguments to the API body', async () => {
    const { call, calls } = await connect([{ body: { planId: 'p', status: 'waiting' } }]);
    await call('propose_plan', {
      summary: 'Ship it',
      tasks: [{ title: 'Write note', agent_or_role: 'writer', project_id: 'proj' }],
    });
    expect(calls[0].body).toEqual({
      summary: 'Ship it',
      tasks: [{ title: 'Write note', agentOrRole: 'writer', projectId: 'proj' }],
    });
  });

  it('maps a goal without tasks, and keeps an empty list for the API to refuse (#156)', async () => {
    const { call, calls } = await connect([{ body: {} }, { body: {} }]);
    await call('propose_plan', { goal_id: 'g', goal_workflow_id: 'w', tasks: [] });
    expect(calls[0].body).toEqual({ goal: { goalId: 'g', workflowId: 'w' } });
    await call('propose_plan', {});
    expect(calls[1].body).toEqual({ tasks: [] });
  });

  it('maps hires and questions, and drops an empty task list next to questions (#158)', async () => {
    const { call, calls } = await connect([{ body: {} }, { body: {} }]);
    const hires = [{ template: 'content-writer', name: 'Mina' }];
    await call('propose_plan', { hires, tasks: [{ title: 'Write', agent_or_role: 'Mina' }] });
    expect(calls[0].body).toEqual({ hires, tasks: [{ title: 'Write', agentOrRole: 'Mina' }] });
    const questions = [{ question: 'Who reads it?', options: ['Everyone', 'Developers'] }];
    await call('propose_plan', { questions, tasks: [] });
    expect(calls[1].body).toEqual({ questions });
  });

  it('posts to the run route with the run token only', async () => {
    const { call, calls } = await connect([{ body: { task: { title: 'T' }, handoff: null } }]);
    expect(await call('read_task')).toEqual({
      text: JSON.stringify({ task: { title: 'T' }, handoff: null }),
      isError: false,
    });
    expect(calls[0].url).toBe(`http://api.test/api/v1/runner/runs/${RUN}/platform/read_task`);
    expect(calls[0].headers).not.toHaveProperty('Authorization');
    expect(calls[0].headers).toMatchObject({
      'x-crewfloor-run-token': 'run-t',
    });
  });

  it('passes progress and comments through', async () => {
    const { call, calls } = await connect([]);
    await call('report_progress', { text: 'Half', percent: 50 });
    await call('comment', { text: 'Note' });
    expect(calls.map((c) => [c.url.split('/').at(-1), c.body])).toEqual([
      ['report_progress', { text: 'Half', percent: 50 }],
      ['comment', { text: 'Note' }],
    ]);
  });

  it('maps report_tests arguments to the API body (#10)', async () => {
    const { call, calls } = await connect([]);
    await call('report_tests', { suite: 'unit', passed: 3, failed: 1, duration_ms: 120 });
    expect(calls[0].url.split('/').at(-1)).toBe('report_tests');
    expect(calls[0].body).toEqual({ suite: 'unit', passed: 3, failed: 1, durationMs: 120 });
  });

  it('records a hand-off and surfaces a second one as an error', async () => {
    const { call, calls } = await connect([
      { body: { ok: true } },
      { status: 409, body: { error: 'This run already handed off' } },
    ]);
    const args = { summary: 'Done', to_step: 'review', verdict: 'pass', payload: { pr: 1 } };
    expect(await call('handoff', args)).toEqual({ text: HANDOFF_DONE, isError: false });
    expect(calls[0].body).toEqual({
      summary: 'Done',
      toStep: 'review',
      verdict: 'pass',
      payload: { pr: 1 },
    });
    expect(await call('handoff', args)).toEqual({
      text: 'This run already handed off',
      isError: true,
    });
  });

  it('repeats request_approval with the same id until decided, through API failures', async () => {
    const { call, calls, wait } = await connect([
      { body: { decision: null } },
      { status: 503, body: {} },
      { body: { decision: 'allow' } },
    ]);
    const reply = await call('request_approval', { question: 'Ship?', options: ['yes', 'no'] });
    expect(JSON.parse(reply.text)).toMatchObject({ decision: 'allow' });
    expect(new Set(calls.map((c) => c.body.approvalId)).size).toBe(1);
    expect(calls[0].body).toMatchObject({ question: 'Ship?', options: ['yes', 'no'] });
    expect(wait).toHaveBeenCalledTimes(2);
  });

  it('repeats assign_task with the same request id while pending', async () => {
    const assigned = { status: 'assigned', taskId: 't', runId: 'r' };
    const { call, calls } = await connect([{ body: { status: 'pending' } }, { body: assigned }]);
    const reply = await call('assign_task', {
      title: 'Write docs',
      brief: 'All of them',
      agent_or_role: 'writer',
      parent: 'p',
    });
    expect(JSON.parse(reply.text)).toEqual(assigned);
    expect(calls[0].body).toMatchObject({
      title: 'Write docs',
      brief: 'All of them',
      agentOrRole: 'writer',
      parentTaskId: 'p',
    });
    expect(calls[1].body.requestId).toBe(calls[0].body.requestId);
  });

  it('stops waiting on a refusal, such as a finished run', async () => {
    const { call, calls } = await connect([
      { body: { decision: null } },
      { status: 403, body: { error: 'This run has ended' } },
    ]);
    expect(await call('request_approval', { question: 'Ship?' })).toEqual({
      text: 'This run has ended',
      isError: true,
    });
    expect(calls).toHaveLength(2);
  });

  it('pins the SDK version it records', () => {
    const pkg = JSON.parse(readFileSync('apps/runner/package.json', 'utf8'));
    expect(pkg.dependencies['@modelcontextprotocol/sdk']).toBe(MCP_SDK_TESTED_VERSION);
  });
});

describe('platform MCP server over stdio', () => {
  let api: Server;
  const seen: { url?: string; headers?: Record<string, unknown> }[] = [];
  const original = { ...runnerConfig };
  beforeAll(async () => {
    api = createServer((req, res) => {
      seen.push({ url: req.url, headers: req.headers });
      res.setHeader('content-type', 'application/json').end('{"task":null,"handoff":null}');
    });
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
    runnerConfig.api = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    runnerConfig.token = 'runner-token-stdio';
  });
  afterAll(() => {
    Object.assign(runnerConfig, original);
    api.close();
  });

  it('starts from its launch spec and calls the API with the run token from its own env', async () => {
    const spec = platformMcpServer({ id: RUN, platformToken: 'run-token-stdio' } as RunInput)!;
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StdioClientTransport({ command: spec.command!, args: spec.args, env: spec.env }),
    );
    try {
      const reply = (await client.callTool({ name: 'read_task', arguments: {} })) as any;
      expect(reply.content[0].text).toBe('{"task":null,"handoff":null}');
    } finally {
      await client.close();
    }
    expect(seen[0].url).toBe(`/api/v1/runner/runs/${RUN}/platform/read_task`);
    expect(JSON.stringify(spec)).not.toContain('runner-token-stdio');
    expect(seen[0].headers).not.toHaveProperty('authorization');
    expect(seen[0].headers).toMatchObject({
      'x-crewfloor-run-token': 'run-token-stdio',
    });
  });

  it('keeps the runner token out of the environment its child processes inherit', async () => {
    vi.stubEnv('RUNNER_TOKEN', 'runner-token-from-env');
    vi.resetModules();
    const fresh = await import('../apps/runner/src/config');
    expect(fresh.runnerConfig.token).toBe('runner-token-from-env');
    expect(process.env.RUNNER_TOKEN).toBeUndefined();
    vi.unstubAllEnvs();
  });

  it('is left out when the launch has no run token', () => {
    expect(platformMcpServer({ id: RUN } as RunInput)).toBeUndefined();
  });
});
