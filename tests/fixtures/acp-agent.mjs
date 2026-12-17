#!/usr/bin/env node
// #114: a fixture ACP agent (JSON-RPC 2.0 over stdio). The prompt text picks the scenario:
//   PUSH  asks to run `git push origin main` (Crewfloor must refuse it)
//   ASK   asks to run `npm test`, then reports what it was answered
//   WAIT  keeps the turn open until session/cancel
//   STOP  ends the turn with max_tokens
// Anything else writes a file through a permission request and answers.
// FIXTURE_ACP_LOG, when set, receives every message this agent reads, one per line.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const log = (m) =>
  process.env.FIXTURE_ACP_LOG &&
  appendFileSync(process.env.FIXTURE_ACP_LOG, JSON.stringify(m) + '\n');
let next = 1000;
const waiting = new Map();
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = next++;
    waiting.set(id, resolve);
    send({ id, method, params });
  });
const update = (sessionId, u) =>
  send({ method: 'session/update', params: { sessionId, update: u } });
let cancel = () => {};

async function prompt(id, { sessionId, prompt: blocks }) {
  const text = blocks.map((b) => b.text).join('');
  const call = (toolCallId, kind, title, rawInput) => {
    update(sessionId, {
      sessionUpdate: 'tool_call',
      toolCallId,
      title,
      kind,
      status: 'pending',
      rawInput,
    });
    return ask('session/request_permission', {
      sessionId,
      toolCall: { toolCallId, title, kind, rawInput },
      options: [
        { optionId: 'yes', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
        { optionId: 'no', name: 'Reject', kind: 'reject_once' },
      ],
    });
  };
  if (text.includes('WAIT')) {
    await new Promise((resolve) => (cancel = resolve));
    return send({ id, result: { stopReason: 'cancelled' } });
  }
  if (text.includes('STOP')) return send({ id, result: { stopReason: 'max_tokens' } });
  let answer;
  if (text.includes('PUSH'))
    answer = await call('t1', 'execute', 'bash', { command: 'git push origin main' });
  else if (text.includes('ASK'))
    answer = await call('t1', 'execute', 'bash', { command: 'npm test' });
  else {
    update(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'Writing.' },
    });
    answer = await call('t1', 'edit', 'write notes.md', { filePath: 'notes.md', content: 'hi' });
  }
  const picked = answer.outcome.optionId ?? answer.outcome.outcome;
  update(sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId: 't1',
    status: picked === 'yes' ? 'completed' : 'failed',
    rawOutput: { picked },
  });
  update(sessionId, {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: `Answer: ${picked}. ` },
  });
  update(sessionId, {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: 'Done.' },
  });
  update(sessionId, {
    sessionUpdate: 'usage_update',
    used: 100,
    size: 1000,
    cost: { amount: 0.25, currency: 'USD' },
  });
  send({
    id,
    result: {
      stopReason: 'end_turn',
      usage: {
        inputTokens: 10,
        outputTokens: 5,
        thoughtTokens: 2,
        cachedReadTokens: 3,
        totalTokens: 20,
      },
    },
  });
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  log(m);
  if (m.method === undefined) return waiting.get(m.id)?.(m.result);
  const { id, method, params } = m;
  if (method === 'initialize')
    return send({
      id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, mcpCapabilities: { http: false } },
        authMethods: [],
      },
    });
  if (method === 'session/new')
    return send({
      id,
      result: {
        sessionId: 'acp-1',
        configOptions: [{ id: 'effort', category: 'thought_level', currentValue: 'medium' }],
      },
    });
  if (method === 'session/load') {
    update(params.sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'REPLAYED' },
    });
    return send({ id, result: {} });
  }
  if (method === 'session/set_config_option') return send({ id, result: { configOptions: [] } });
  if (method === 'session/prompt') return void prompt(id, params);
  if (method === 'session/cancel') return cancel();
  send({ id, error: { code: -32601, message: `Unknown method ${method}` } });
});
