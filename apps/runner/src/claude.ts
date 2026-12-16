import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import {
  STEP_REPORT_JSON_SCHEMA,
  type AdapterContext,
  type AgentAdapter,
  type RunInput,
} from '@crewfloor/shared';
import { allowed, createEventState, emitProviderEvent, emitResult } from './claude-events.js';
import { toolDecision } from './claude-permission.js';
import { PRE_TOOL_HOOK_ID, preToolUse } from './claude-hooks.js';
import {
  agentMcpServers,
  disallowedFor,
  permissionMode,
  claudeMcpServers,
  denyMcpTool,
  mcpToolGranted,
  runEnvironment,
} from './claude-sdk.js';
import { providerEnvironment, runMcpServers, runnerConfig } from './config.js';

export const CLAUDE_TESTED_VERSION = '2.1.272';

type SpawnClaude = (
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; stdio: 'pipe' },
) => ChildProcessWithoutNullStreams;

function claudeArgs(input: RunInput, mcpConfig?: string) {
  return [
    '--print',
    '--verbose',
    '--output-format',
    'stream-json',
    '--input-format',
    'stream-json',
    '--include-partial-messages',
    '--include-hook-events',
    '--forward-subagent-text',
    '--permission-mode',
    permissionMode(input),
    '--permission-prompt-tool',
    'stdio',
    // #111: nobody answers an unattended run; the PreToolUse hook decides, the rest is denied.
    ...(input.unattended ? ['--permission-prompts', 'none'] : []),
    '--setting-sources=project',
    ...(input.model ? ['--model', input.model] : []),
    // `--effort` verified in `claude --help` (2.1.333).
    ...(input.effort ? ['--effort', input.effort] : []),
    ...(input.sessionId ? ['--resume', input.sessionId] : []),
    ...(input.budgetCapUsd !== undefined ? ['--max-budget-usd', String(input.budgetCapUsd)] : []),
    ...(input.instructions ? ['--append-system-prompt', input.instructions] : []),
    // #106: a workflow step ends with its report as structured output (`--json-schema` in -p mode).
    ...(input.stepReport ? ['--json-schema', JSON.stringify(STEP_REPORT_JSON_SCHEMA)] : []),
    ...(mcpConfig ? ['--mcp-config', mcpConfig] : []),
    // Agentless launches keep the user's own servers; agent runs get only their grants.
    ...(input.mcpServers ? ['--strict-mcp-config'] : []),
    // #26: the agent's Bash allow rules skip the approval inbox; one comma-joined value.
    ...(allowed(input).length ? ['--allowedTools', allowed(input).join(',')] : []),
    // One comma-joined value: the flag is variadic and would swallow a following argument.
    ...(disallowedFor(input).length ? ['--disallowedTools', disallowedFor(input).join(',')] : []),
    // `--plugin-dir` verified in `claude --help` (2.1.333); one per effective host plugin.
    ...(input.plugins ?? []).flatMap((p) => ['--plugin-dir', p.path]),
  ];
}

/**
 * An agent run gets only its granted servers and its plugins' servers, every run the platform
 * server. The config holds resolved secrets and the run's tokens, so it goes to a 0600 file in
 * the runner's state dir (never argv) and is removed when the run ends.
 */
async function writeMcpConfig(input: RunInput, context: AdapterContext) {
  const servers = runMcpServers(input);
  if (!input.mcpServers && !servers.length) return undefined;
  // Without strict mode (agentless launches) Claude Code starts plugin servers itself.
  const mcpServers = input.mcpServers
    ? await agentMcpServers(input, context, servers)
    : claudeMcpServers(servers);
  const dir = path.join(runnerConfig.state, 'mcp');
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${input.id}.json`);
  await fs.writeFile(file, JSON.stringify({ mcpServers }), { mode: 0o600 });
  return file;
}

/** Agent runs get only their grants (and the platform server); agentless launches keep theirs. */
const mcpGranted = (input: RunInput) =>
  input.mcpServers
    ? (toolName: string) => mcpToolGranted(toolName, input.mcpServers, input.plugins)
    : null;

function write(child: ChildProcessWithoutNullStreams, message: unknown) {
  if (!child.stdin.destroyed && !child.stdin.writableEnded)
    child.stdin.write(JSON.stringify(message) + '\n');
}

export function createClaudeCliAdapter(spawnClaude: SpawnClaude = spawn): AgentAdapter {
  return {
    capabilities: {
      launch: true,
      continue: true,
      cancel: true,
      approvals: true,
      skills: true,
      discovery: true,
      subagents: true,
    },
    async run(input, context) {
      if (context.signal.aborted) throw new Error('Cancelled');
      const env = runEnvironment(providerEnvironment('claude'), input);
      const mcpConfig = await writeMcpConfig(input, context);
      try {
        await runCli(spawnClaude, input, context, env, mcpConfig);
      } finally {
        if (mcpConfig) await fs.rm(mcpConfig, { force: true });
      }
    },
  };
}

async function runCli(
  spawnClaude: SpawnClaude,
  input: RunInput,
  context: AdapterContext,
  env: NodeJS.ProcessEnv,
  mcpConfig: string | undefined,
) {
  const child = spawnClaude(runnerConfig.claude, claudeArgs(input, mcpConfig), {
    cwd: input.path,
    env,
    stdio: 'pipe',
  });
  // The CLI can exit before a write lands; EPIPE then must not crash the runner (#50). The exit
  // handler below reports the run.
  child.stdin.on('error', () => {});
  const state = createEventState();
  let sawResult = false;
  let resultError: Error | undefined;
  let protocolError: Error | undefined;
  let stderr = '';
  let chain = Promise.resolve();
  let killTimer: NodeJS.Timeout | undefined;

  child.stderr.on('data', (data) => {
    stderr = (stderr + data.toString()).slice(-4000);
  });
  const abort = () => {
    child.kill('SIGTERM');
    killTimer = setTimeout(() => child.kill('SIGKILL'), 5000);
    killTimer.unref();
  };
  context.signal.addEventListener('abort', abort, { once: true });

  createInterface({ input: child.stdout }).on('line', (line) => {
    chain = chain
      .then(async () => {
        let message: any;
        try {
          message = JSON.parse(line);
        } catch {
          throw new Error('Claude CLI emitted invalid JSON in stream-json mode');
        }
        // The CLI's answer to our initialize: a refusal means the hook below is not in place.
        if (message.type === 'control_response') {
          if (message.response?.subtype === 'error')
            throw new Error(`Claude CLI refused the Crewfloor hooks: ${message.response.error}`);
          return;
        }
        if (message.type === 'control_request' && message.request?.subtype === 'hook_callback') {
          const response =
            message.request.callback_id === PRE_TOOL_HOOK_ID
              ? await preToolUse(input, context, message.request.input ?? {}, mcpGranted(input))
              : {};
          write(child, {
            type: 'control_response',
            response: { subtype: 'success', request_id: message.request_id, response },
          });
          return;
        }
        if (message.type === 'control_request') {
          if (message.request?.subtype !== 'can_use_tool')
            throw new Error(`Unsupported Claude CLI request: ${message.request?.subtype}`);
          const toolName: string = message.request.tool_name;
          // shortcut: only prompted tools pass here; a tool pre-allowed in project settings
          // skips it. Server-level filtering (--strict-mcp-config) is exact.
          const ungranted =
            input.mcpServers &&
            toolName.startsWith('mcp__') &&
            !toolName.startsWith('mcp__crewfloor__') &&
            !mcpToolGranted(toolName, input.mcpServers, input.plugins);
          if (ungranted) await denyMcpTool(context, toolName);
          const response = ungranted
            ? {
                behavior: 'deny' as const,
                message: 'Denied by the user in Crewfloor',
                toolUseID: message.request.tool_use_id,
              }
            : await toolDecision(context, {
                toolName,
                input: message.request.input,
                toolUseId: message.request.tool_use_id,
                decisionReason: message.request.decision_reason,
              });
          write(child, {
            type: 'control_response',
            response: { subtype: 'success', request_id: message.request_id, response },
          });
          return;
        }
        await emitProviderEvent(message, context, state, input);
        if (message.type === 'result') {
          sawResult = true;
          resultError = await emitResult(message, context, {}, state);
          child.stdin.end();
        }
      })
      .catch((error) => {
        protocolError = error;
        child.kill('SIGTERM');
      });
  });

  // #111: Crewfloor's denials as a PreToolUse hook over the control protocol (as the SDK does):
  // Claude Code calls it before permission rules and modes, so project settings cannot skip it.
  write(child, {
    type: 'control_request',
    request_id: 'crewfloor-initialize',
    request: {
      subtype: 'initialize',
      hooks: { PreToolUse: [{ hookCallbackIds: [PRE_TOOL_HOOK_ID], onFailure: 'block' }] },
    },
  });
  write(child, {
    type: 'user',
    session_id: '',
    message: { role: 'user', content: [{ type: 'text', text: input.prompt }] },
    parent_tool_use_id: null,
  });

  const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolve, reject) => {
      child.once('error', reject);
      // `close` waits for stdout/stderr to drain, so every final JSONL line is
      // queued before we await the parser chain below.
      child.once('close', (code, signal) => resolve({ code, signal }));
    },
  ).finally(() => {
    context.signal.removeEventListener('abort', abort);
    if (killTimer) clearTimeout(killTimer);
  });
  await chain;
  if (protocolError) throw protocolError;
  if (context.signal.aborted) throw new Error('Cancelled');
  if (resultError) throw resultError;
  if (exit.code !== 0)
    throw new Error(
      `Claude CLI exited ${exit.code ?? exit.signal ?? 'unexpectedly'}${stderr ? `: ${stderr.slice(-500)}` : ''}`,
    );
  if (!sawResult) throw new Error('Claude CLI ended without a final result');
}

export const claudeAdapter = createClaudeCliAdapter();
