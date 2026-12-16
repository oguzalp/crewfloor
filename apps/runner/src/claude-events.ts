import type { AdapterContext, RunInput } from '@crewfloor/shared';

/** #106: the tool Claude ends a structured-output turn with; its call is the report, not work. */
export const STRUCTURED_OUTPUT_TOOL = 'StructuredOutput';

/** Stream-json (CLI) and the Agent SDK share message shapes, so both adapters map them here. */
export function createEventState() {
  return {
    rootId: '',
    streamingMessageId: '',
    streamed: new Set<string>(),
    baselineSent: false,
    taskTitles: new Map<string, string>(),
    // #100: the last plan rate-limit status Claude reported (subscription sign-in only).
    rateLimit: null as RateLimitInfo | null,
    // #106: StructuredOutput calls, left out of the timeline so the answer before them counts.
    hiddenTools: new Set<string>(),
  };
}
type RateLimitInfo = {
  status?: string;
  resetsAt?: number;
  rateLimitType?: string;
  utilization?: number;
};
export type EventState = ReturnType<typeof createEventState>;

/** Init frames that publish `effort` carry the level after model downgrades; else the sent one. */
function claudeEffort(init: { effort?: string | null }, input: RunInput) {
  const requested = input.effort ?? null;
  return { requested, applied: requested && init.effort !== undefined ? init.effort : requested };
}

export async function emitProviderEvent(
  message: any,
  context: AdapterContext,
  state: EventState,
  input: RunInput,
) {
  // #111: a call Claude Code denied itself (auto mode's classifier, `--permission-prompts none`).
  // Crewfloor's own hook denials are already recorded by the hook.
  // Attended runs record denials where they are made (`withPermissions`), so only unattended here.
  if (message.type === 'system' && message.subtype === 'permission_denied') {
    if (!input.unattended || message.decision_reason_type === 'hook') return;
    const toolName = String(message.tool_name ?? '');
    await context.emit('error', {
      message: `Claude denied ${toolName || 'a tool call'}: ${message.decision_reason || message.message || 'no reason given'}`,
      toolName,
    });
    context.onDenied?.(toolName || 'a tool call');
    return;
  }
  // #100: plan usage (5-hour, 7-day windows) as Claude reports it; the API keeps the latest per sign-in.
  if (message.type === 'rate_limit_event' && message.rate_limit_info) {
    const info = message.rate_limit_info as RateLimitInfo;
    state.rateLimit = info;
    await context.emit('rate_limit', {
      status: info.status ?? null,
      window: info.rateLimitType ?? null,
      utilization: typeof info.utilization === 'number' ? info.utilization : null,
      resetsAt: resetIso(info.resetsAt),
    });
    return;
  }
  if (message.type === 'stream_event' && message.event?.type === 'message_start')
    state.streamingMessageId = message.event.message?.id || '';
  if (
    message.type === 'stream_event' &&
    message.event?.type === 'content_block_delta' &&
    message.event.delta?.type === 'text_delta'
  ) {
    if (state.streamingMessageId) state.streamed.add(state.streamingMessageId);
    await context.emit('message', {
      text: message.event.delta.text,
      delta: true,
      parentToolUseId: message.parent_tool_use_id,
    });
  }

  if (message.type === 'system' && message.subtype === 'init') {
    state.rootId = message.session_id;
    await context.emit('session', {
      nativeId: state.rootId,
      provider: 'claude',
      root: true,
      title: input.prompt.slice(0, 120),
      path: input.path,
      status: 'running',
      evidence: 'provider_event',
      effort: claudeEffort(message, input),
      configHash: input.configHash,
    });
  }

  const usage = message.message?.usage;
  if (message.type === 'assistant' && !message.parent_tool_use_id && !state.baselineSent && usage) {
    state.baselineSent = true;
    // First main-loop reply: everything sent so far is the configuration, not the work.
    const baselineContextTokens =
      (usage.input_tokens ?? 0) +
      (usage.cache_creation_input_tokens ?? 0) +
      (usage.cache_read_input_tokens ?? 0);
    await context.emit('session', {
      nativeId: state.rootId,
      provider: 'claude',
      root: true,
      title: input.prompt.slice(0, 120),
      path: input.path,
      status: 'running',
      evidence: 'provider_event',
      baselineContextTokens,
    });
  }

  if (message.type === 'assistant')
    for (const block of message.message?.content || []) {
      if (
        block.type === 'text' &&
        !state.streamed.has(message.message?.id || state.streamingMessageId)
      )
        await context.emit('message', {
          text: block.text,
          delta: false,
          parentToolUseId: message.parent_tool_use_id,
        });
      if (block.type === 'tool_use' && block.name === STRUCTURED_OUTPUT_TOOL)
        state.hiddenTools.add(block.id);
      else if (block.type === 'tool_use')
        await context.emit('tool', {
          name: block.name,
          input: block.input,
          id: block.id,
          phase: 'started',
        });
    }

  if (message.type === 'user')
    for (const block of message.message?.content || [])
      if (block.type === 'tool_result' && !state.hiddenTools.has(block.tool_use_id))
        await context.emit('tool', {
          id: block.tool_use_id,
          result: block.content,
          isError: block.is_error,
          phase: 'completed',
        });

  if (message.type === 'system' && message.subtype === 'task_started') {
    const title = message.subagent_type || message.description || 'Subagent';
    state.taskTitles.set(message.task_id, title);
    await context.emit('session', {
      nativeId: message.task_id,
      provider: 'claude',
      parentId: state.rootId,
      title,
      status: 'running',
      evidence: 'provider_event',
    });
  }
  if (message.type === 'system' && message.subtype === 'task_updated')
    await context.emit('session', {
      nativeId: message.task_id,
      provider: 'claude',
      parentId: state.rootId,
      title: message.patch?.description || state.taskTitles.get(message.task_id) || 'Subagent',
      status:
        ({ killed: 'interrupted', paused: 'waiting_approval' } as Record<string, string>)[
          message.patch?.status
        ] ||
        message.patch?.status ||
        'unknown',
      evidence: 'provider_event',
    });
  if (message.type === 'system' && message.subtype === 'task_notification')
    await context.emit('session', {
      nativeId: message.task_id,
      provider: 'claude',
      parentId: state.rootId,
      title: state.taskTitles.get(message.task_id) || message.summary || 'Subagent',
      status:
        ({ stopped: 'interrupted' } as Record<string, string>)[message.status] || message.status,
      evidence: 'provider_event',
    });
}

/** Claude stopped itself at the run's `maxBudgetUsd`; the runner reports it as `reason: budget`. */
export class BudgetStop extends Error {}

/**
 * #100: the provider refused the run because a plan usage limit is used up. Not a failure of the
 * work: the runner reports `reason: provider_limit` and the API holds and resumes at `resetsAt`.
 */
export class ProviderLimitStop extends Error {
  constructor(
    message: string,
    readonly resetsAt: string | null = null,
  ) {
    super(message);
  }
}
// Claude: "You've hit your 5-hour limit · resets 9pm"; Codex: "You've hit your usage limit".
const limitText = /hit your [\w\s-]*limit|usage limit|limit reached|rate[ _-]?limit/i;
/** A provider error that is a usage limit, or null. */
export function providerLimitFrom(error: unknown, resetsAt: string | null = null) {
  if (error instanceof ProviderLimitStop) return error;
  const message = error instanceof Error ? error.message : String(error ?? '');
  return limitText.test(message) ? new ProviderLimitStop(message, resetsAt) : null;
}
// Claude sends epoch seconds; a value that looks like milliseconds is taken as is.
function resetIso(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return new Date(value < 1e12 ? value * 1000 : value).toISOString();
}

/** Emits the run's reported usage; returns the run's failure, or undefined on success. */
export async function emitResult(
  message: any,
  context: AdapterContext,
  extra: Record<string, unknown> = {},
  state?: EventState,
) {
  await context.emit('usage', {
    ...message.usage,
    costUsd: message.total_cost_usd,
    modelUsage: message.modelUsage,
    ...extra,
  });
  // #106: a workflow step's report; the API validates it before it routes anything.
  if (message.structured_output && typeof message.structured_output === 'object')
    await context.emit('message', {
      kind: 'report',
      text: String((message.structured_output as { summary?: unknown }).summary ?? ''),
      report: message.structured_output,
    });
  const text = (message.errors || [message.result || 'Claude run failed']).join('; ');
  if (message.subtype === 'error_max_budget_usd') return new BudgetStop(text);
  // #106: no valid report is not a failed run: the workflow falls back to the handoff tool or a
  // status line, and asks again or escalates as for any step without its status.
  if (message.subtype === 'error_max_structured_output_retries') {
    await context.emit('error', { message: `The step returned no valid report: ${text}` });
    return undefined;
  }
  if (!message.is_error) return undefined;
  const resetsAt = resetIso(state?.rateLimit?.resetsAt);
  if (state?.rateLimit?.status === 'rejected') return new ProviderLimitStop(text, resetsAt);
  return providerLimitFrom(new Error(text), resetsAt) ?? new Error(text);
}

/** Tools a run allows without asking: the platform tools and the agent's Bash rules (#26). */
export const allowed = (input: Pick<RunInput, 'platformToken' | 'allowedTools'>) => [
  ...(input.platformToken ? ['mcp__crewfloor'] : []),
  ...(input.allowedTools ?? []),
];
