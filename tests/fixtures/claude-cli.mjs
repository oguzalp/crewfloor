#!/usr/bin/env node
import readline from 'node:readline';

if (!process.argv.includes('--verbose')) {
  console.error('Fixture requires --verbose for stream-json output');
  process.exit(2);
}

const lines = readline.createInterface({ input: process.stdin });
let prompt = '';
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n');

lines.on('line', (line) => {
  const message = JSON.parse(line);
  if (message.type === 'user') {
    prompt = message.message.content[0].text;
    send({ type: 'system', subtype: 'init', session_id: 'root', uuid: 'init' });
    if (prompt === 'EOF') {
      process.exit(0);
      return;
    }
    send({
      type: 'control_request',
      request_id: 'permission-1',
      request: {
        subtype: 'can_use_tool',
        // `TOOL <name>` asks about that tool instead of Write.
        tool_name: prompt.startsWith('TOOL ') ? prompt.slice(5) : 'Write',
        input: { file_path: '/tmp/fixture/test.txt' },
        tool_use_id: 'tool-1',
      },
    });
  }
  if (message.type === 'control_response') {
    const decision = message.response.response;
    if (prompt === 'FAIL' || decision.behavior === 'deny') {
      send({ type: 'result', is_error: true, errors: ['Fixture failure'], usage: {} });
      return;
    }
    if (prompt === 'BUDGET') {
      send({
        type: 'result',
        subtype: 'error_max_budget_usd',
        is_error: true,
        errors: ['Reached maximum budget ($0.5)'],
        usage: { input_tokens: 40 },
        total_cost_usd: 0.52,
      });
      return;
    }
    send({
      type: 'system',
      subtype: 'task_started',
      task_id: 'child',
      subagent_type: 'Reviewer',
      description: 'Review',
      uuid: 'task',
      session_id: 'root',
    });
    send({
      type: 'stream_event',
      event: { type: 'message_start', message: { id: 'm1' } },
      parent_tool_use_id: null,
    });
    send({
      type: 'stream_event',
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hello' } },
      parent_tool_use_id: null,
    });
    send({
      type: 'assistant',
      message: { id: 'm1', content: [{ type: 'text', text: 'Hello' }] },
      parent_tool_use_id: null,
    });
    send({
      type: 'result',
      is_error: false,
      usage: { input_tokens: 12, cache_read_input_tokens: 4 },
      total_cost_usd: 0.001,
      modelUsage: {
        'claude-sonnet-5-5': {
          inputTokens: 12,
          outputTokens: 30,
          cacheReadInputTokens: 4,
          cacheCreationInputTokens: 8,
          costUSD: 0.00072,
        },
        'claude-haiku-5-5': {
          inputTokens: 100,
          outputTokens: 50,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0,
          costUSD: 0.000035,
        },
      },
    });
  }
});
