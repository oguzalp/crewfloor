#!/usr/bin/env node
// Deterministic protocol fixture. This does not contact a model or run tools.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
// FIXTURE_LOG records argv, the MCP env var the run passed, leaks, and every method received.
const log = (entry) =>
  process.env.FIXTURE_LOG && appendFileSync(process.env.FIXTURE_LOG, JSON.stringify(entry) + '\n');
// `leaked` lists env values a test marked as never allowed in the provider's env.
log({
  argv: process.argv.slice(2),
  docsToken: process.env.DOCS_TOKEN ?? null,
  leaked: Object.values(process.env).filter((v) => v?.startsWith('leak-check-')),
});
const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
let mode = '';
const finish = (status = 'completed') =>
  send({ method: 'turn/completed', params: { threadId: 'root', turn: { id: 'turn-1', status } } });
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method) log({ method: m.method, params: m.params });
  if (m.method === 'mcpServerStatus/list')
    return send({
      id: m.id,
      result: JSON.parse(process.env.FIXTURE_MCP_STATUS || '{"data":[],"nextCursor":null}'),
    });
  if (m.method === 'initialize') return send({ id: m.id, result: { userAgent: 'fixture' } });
  if (m.method === 'thread/start' || m.method === 'thread/resume')
    return send({ id: m.id, result: { thread: { id: 'root' } } });
  if (m.method === 'turn/start') {
    mode = m.params.input[0].text;
    send({ id: m.id, result: { turn: { id: 'turn-1' } } });
    // `approval {"method":…,"params":…}` replays a specific approval request.
    if (mode === 'approval' || mode.startsWith('approval {')) {
      const custom = mode === 'approval' ? {} : JSON.parse(mode.slice(9));
      return send({
        id: 900,
        method: custom.method ?? 'item/commandExecution/requestApproval',
        params: {
          threadId: 'root',
          turnId: 'turn-1',
          ...(custom.params ?? { command: 'fixture-only' }),
        },
      });
    }
    if (mode === 'cancel') return;
    if (['interrupted', 'failed', 'unknown'].includes(mode)) return finish(mode);
    send({
      method: 'turn/completed',
      params: { threadId: 'child', turn: { id: 'child-turn', status: 'completed' } },
    });
    const usage = (threadId, inputTokens, cachedInputTokens, outputTokens) =>
      send({
        method: 'thread/tokenUsage/updated',
        params: {
          threadId,
          turnId: 'turn-1',
          tokenUsage: {
            total: { inputTokens, cachedInputTokens, outputTokens, reasoningOutputTokens: 0 },
            last: { inputTokens, cachedInputTokens, outputTokens, reasoningOutputTokens: 0 },
            modelContextWindow: 1050000,
          },
        },
      });
    usage('root', 100, 40, 10);
    usage('child', 50, 0, 5);
    usage('root', 300, 140, 30);
    setTimeout(() => {
      send({
        method: 'item/agentMessage/delta',
        params: { threadId: 'root', itemId: 'm1', delta: 'Fixture response' },
      });
      finish();
    }, 25);
  }
  if (m.id === 900) {
    send({
      method: 'item/agentMessage/delta',
      params: { threadId: 'root', itemId: 'm1', delta: m.result.decision },
    });
    finish();
  }
  if (m.method === 'turn/interrupt') {
    send({ id: m.id, result: {} });
    finish('interrupted');
  }
});
