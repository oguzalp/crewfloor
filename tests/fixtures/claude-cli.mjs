#!/usr/bin/env node
import readline from 'node:readline';

if (!process.argv.includes('--verbose')) {
  console.error('Fixture requires --verbose for stream-json output');
  process.exit(2);
}

const lines = readline.createInterface({ input: process.stdin });
let prompt = '';
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n');

let preToolHook = null;

lines.on('line', (line) => {
  const message = JSON.parse(line);
  // #111: the client registers its PreToolUse hook over the control protocol.
  if (message.type === 'control_request' && message.request.subtype === 'initialize') {
    preToolHook = message.request.hooks?.PreToolUse?.[0]?.hookCallbackIds?.[0] ?? null;
    send({
      type: 'control_response',
      response: { subtype: 'success', request_id: message.request_id, response: {} },
    });
    return;
  }
  if (message.type === 'user') {
    prompt = message.message.content[0].text;
    send({ type: 'system', subtype: 'init', session_id: 'root', uuid: 'init' });
    if (prompt === 'EOF') {
      process.exit(0);
      return;
    }
    // `HOOK <command>`: a Bash call a project allow rule pre-approved, so only the hook sees it.
    if (prompt.startsWith('HOOK ')) {
      if (!preToolHook) {
        send({
          type: 'result',
          is_error: true,
          errors: ['No PreToolUse hook registered'],
          usage: {},
        });
        return;
      }
      send({
        type: 'control_request',
        request_id: 'hook-1',
        request: {
          subtype: 'hook_callback',
          callback_id: preToolHook,
          input: {
            hook_event_name: 'PreToolUse',
            tool_name: 'Bash',
            tool_input: { command: prompt.slice(5) },
            tool_use_id: 'tool-1',
          },
          tool_use_id: 'tool-1',
        },
      });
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
  if (message.type === 'control_response' && message.response.request_id === 'hook-1') {
    const output = message.response.response;
    const denied = output.hookSpecificOutput?.permissionDecision === 'deny';
    send({
      type: 'assistant',
      message: { id: 'h1', content: [{ type: 'text', text: denied ? 'Blocked' : 'Ran' }] },
      parent_tool_use_id: null,
    });
    send({ type: 'result', is_error: false, result: denied ? 'Blocked' : 'Ran', usage: {} });
    return;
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
