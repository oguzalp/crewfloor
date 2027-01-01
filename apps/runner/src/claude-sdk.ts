import {
  query as sdkQuery,
  type AgentDefinition,
  type CanUseTool,
  type EffortLevel,
  type HookCallback,
  type McpServerConfig,
  type Options,
  type Query,
  type SDKMessage,
} from '@anthropic-ai/claude-agent-sdk';
import {
  questionToolName,
  STEP_REPORT_JSON_SCHEMA,
  type AdapterContext,
  type AgentAdapter,
  type RunInput,
} from '@crewfloor/shared';
import { allowed, createEventState, emitProviderEvent, emitResult } from './claude-events.js';
import { toolDecision } from './claude-permission.js';
import { preToolUse } from './claude-hooks.js';
import {
  providerEnvironment,
  runMcpServers,
  withRunEnv,
  type ResolvedMcpServer,
} from './config.js';
import { ownPluginBrowser } from './browser.js';
import { pluginMcpServers } from './plugin-mcp.js';

/** Pinned exactly in apps/runner/package.json; the SDK bundles its own Claude Code. */
export const CLAUDE_SDK_TESTED_VERSION = '0.3.330';

export type QueryFn = (params: {
  prompt: string;
  options: Options;
}) => AsyncIterable<SDKMessage> & Pick<Query, 'interrupt'>;
type McpGrants = { name: string; tools: string[] | null }[];

/** API-key connections run on the SDK; local sign-in and agentless launches stay on the CLI. */
export const usesClaudeSdk = (input: RunInput) =>
  input.provider === 'claude' &&
  (input.connection?.kind === 'anthropic_key' || input.connection?.kind === 'openrouter_key');

/** A granted registry server's tool, or any tool of a loaded plugin (`mcp__plugin_<name>_…`). */
export function mcpToolGranted(
  toolName: string,
  grants: McpGrants = [],
  plugins: RunInput['plugins'] = [],
) {
  if (plugins.some((p) => toolName.startsWith(`mcp__plugin_${p.name}_`))) return true;
  return grants.some((grant) => {
    const prefix = `mcp__${grant.name}__`;
    return (
      toolName.startsWith(prefix) &&
      (grant.tools === null || grant.tools.includes(toolName.slice(prefix.length)))
    );
  });
}

/** Claude Code's `mcpServers` shape for the granted registry servers, with resolved values. */
export function claudeMcpServers(servers: ResolvedMcpServer[]): Record<string, McpServerConfig> {
  return Object.fromEntries(
    servers.map((s) => [
      s.name,
      s.transport === 'http'
        ? { type: 'http', url: s.url!, headers: s.headers }
        : { type: 'stdio', command: s.command!, args: s.args, env: s.env },
    ]),
  );
}

/** Granted servers plus the loaded plugins' own (#159); a granted name wins on a clash. */
export async function agentMcpServers(
  input: RunInput,
  context: AdapterContext,
  granted: ResolvedMcpServer[],
) {
  const servers = claudeMcpServers(granted);
  const plugins = await pluginMcpServers(input.plugins, new Set(Object.keys(servers)));
  for (const message of plugins.skipped) await context.emit('error', { message });
  const own = input.browser ? ownPluginBrowser(plugins.servers) : plugins.servers;
  return { ...own, ...servers };
}

// ENABLE_TOOL_SEARCH values read in the pinned CLI and SDK: `auto`, truthy = always, falsy = never.
const toolSearchValues = { auto: 'auto', on: 'true', off: 'false' } as const;
/** Sets MCP tool search for runs that ask for a mode; otherwise the host's setting stands. */
export function runEnvironment(env: NodeJS.ProcessEnv, input: RunInput) {
  if (input.toolSearch) env.ENABLE_TOOL_SEARCH = toolSearchValues[input.toolSearch];
  // #111: no session-scoped /loop or CronCreate work that would keep a run open after its turn.
  env.CLAUDE_CODE_DISABLE_CRON = '1';
  return withRunEnv(env, input);
}

/** A denial is recorded on the run as an `error` event, so the user sees why the tool failed. */
export async function denyMcpTool(context: AdapterContext, toolName: string) {
  await context.emit('error', { message: `MCP tool not granted: ${toolName}`, toolName });
}

function subagentDefinitions(input: RunInput): Record<string, AgentDefinition> | undefined {
  if (!input.subagents?.length) return undefined;
  return Object.fromEntries(
    input.subagents.map((sub) => [
      sub.slug,
      {
        description: sub.description,
        prompt: sub.instructions || sub.description,
        ...(sub.model ? { model: sub.model } : {}),
        ...(sub.tools ? { tools: sub.tools } : {}),
      },
    ]),
  );
}

// #111: every call passes Crewfloor's denials first, whatever project settings pre-allow.
const crewfloorGate =
  (input: RunInput, context: AdapterContext, grants: McpGrants): HookCallback =>
  async (hookInput) =>
    preToolUse(input, context, hookInput as Record<string, unknown>, (toolName) =>
      mcpToolGranted(toolName, grants, input.plugins),
    );

const approvals =
  (context: AdapterContext): CanUseTool =>
  async (toolName, toolInput, { toolUseID, decisionReason }) =>
    toolDecision(context, { toolName, input: toolInput, toolUseId: toolUseID, decisionReason });

async function sdkOptions(
  input: RunInput,
  context: AdapterContext,
  abortController: AbortController,
) {
  // Resolved before any provider call: a missing credential fails here, naming the connection.
  const env = runEnvironment(providerEnvironment('claude', input.connection), input);
  const mcpServers = runMcpServers(input);
  return {
    cwd: input.path,
    env,
    abortController,
    ...(input.model ? { model: input.model } : {}),
    // The catalog's Claude levels are the SDK's EffortLevel values (agents.ts).
    ...(input.effort ? { effort: input.effort as EffortLevel } : {}),
    ...(input.sessionId ? { resume: input.sessionId } : {}),
    ...(input.budgetCapUsd !== undefined ? { maxBudgetUsd: input.budgetCapUsd } : {}),
    // #106: a workflow step ends with its report as structured output.
    ...(input.stepReport
      ? { outputFormat: { type: 'json_schema' as const, schema: { ...STEP_REPORT_JSON_SCHEMA } } }
      : {}),
    systemPrompt: {
      type: 'preset',
      preset: 'claude_code',
      ...(input.instructions ? { append: input.instructions } : {}),
    },
    settingSources: ['project'],
    includePartialMessages: true,
    forwardSubagentText: true,
    permissionMode: permissionMode(input),
    ...(input.unattended ? { permissionPrompts: 'none' as const } : {}),
    canUseTool: approvals(context),
    agents: subagentDefinitions(input),
    mcpServers: await agentMcpServers(input, context, mcpServers),
    // Over stdin, not argv: server env and headers hold resolved secrets.
    mcpServersDelivery: 'initialize',
    strictMcpConfig: true,
    // Removed from the model's tool list, not only blocked: no schema tokens per turn.
    ...(disallowedFor(input).length ? { disallowedTools: disallowedFor(input) } : {}),
    // Only the agent's effective host plugins; user settings stay off (settingSources).
    ...(input.plugins?.length
      ? { plugins: input.plugins.map((p) => ({ type: 'local' as const, path: p.path })) }
      : {}),
    // The platform tools act only on this run and are gated by the API, so they never prompt.
    // #26: plus the agent's Bash allow rules, which skip canUseTool.
    ...(allowed(input).length ? { allowedTools: allowed(input) } : {}),
    hooks: {
      PreToolUse: [{ hooks: [crewfloorGate(input, context, mcpServers)] }],
    },
  } satisfies Options;
}

/** #111: Claude's auto mode classifier reviews what an unattended `autoReview` run would ask. */
export const permissionMode = (input: Pick<RunInput, 'unattended' | 'autoReview'>) =>
  input.unattended && input.autoReview ? ('auto' as const) : ('default' as const);

/**
 * Built-in tools left out of the run. #109: an unattended step has nobody to ask, so the question
 * tool is removed instead of only being refused when called.
 */
export const disallowedFor = (input: Pick<RunInput, 'disallowedTools' | 'unattended'>) => [
  ...new Set([...(input.disallowedTools ?? []), ...(input.unattended ? [questionToolName] : [])]),
];

export function createClaudeSdkAdapter(query: QueryFn = sdkQuery): AgentAdapter {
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
      const abortController = new AbortController();
      const run = query({
        prompt: input.prompt,
        options: await sdkOptions(input, context, abortController),
      });
      let killTimer: NodeJS.Timeout | undefined;
      // Interrupt first so the session stays resumable; force-abort if it does not stop.
      const abort = () => {
        killTimer = setTimeout(() => abortController.abort(), 5000);
        killTimer.unref();
        run.interrupt().catch(() => abortController.abort());
      };
      context.signal.addEventListener('abort', abort, { once: true });
      if (context.signal.aborted) abort();
      const state = createEventState();
      let sawResult = false;
      let resultError: Error | undefined;
      try {
        for await (const message of run) {
          await emitProviderEvent(message, context, state, input);
          if (message.type === 'result') {
            sawResult = true;
            resultError = await emitResult(
              message,
              context,
              { costSource: 'provider_estimate' },
              state,
            );
          }
        }
      } catch (error) {
        if (!context.signal.aborted) throw error;
      } finally {
        context.signal.removeEventListener('abort', abort);
        if (killTimer) clearTimeout(killTimer);
      }
      if (context.signal.aborted) throw new Error('Cancelled');
      if (resultError) throw resultError;
      if (!sawResult) throw new Error('Claude Agent SDK ended without a final result');
    },
  };
}

export const claudeSdkAdapter = createClaudeSdkAdapter();
