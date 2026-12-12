import type { AdapterContext, RunInput } from '@crewfloor/shared';

/** Stream-json (CLI) and the Agent SDK share message shapes, so both adapters map them here. */
export function createEventState() {
  return {
    rootId: '',
    streamingMessageId: '',
    streamed: new Set<string>(),
    baselineSent: false,
    taskTitles: new Map<string, string>(),
  };
}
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
      if (block.type === 'tool_use')
        await context.emit('tool', {
          name: block.name,
          input: block.input,
          id: block.id,
          phase: 'started',
        });
    }

  if (message.type === 'user')
    for (const block of message.message?.content || [])
      if (block.type === 'tool_result')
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

/** Emits the run's reported usage; returns the run's failure, or undefined on success. */
export async function emitResult(
  message: any,
  context: AdapterContext,
  extra: Record<string, unknown> = {},
) {
  await context.emit('usage', {
    ...message.usage,
    costUsd: message.total_cost_usd,
    modelUsage: message.modelUsage,
    ...extra,
  });
  const text = (message.errors || [message.result || 'Claude run failed']).join('; ');
  if (message.subtype === 'error_max_budget_usd') return new BudgetStop(text);
  return message.is_error ? new Error(text) : undefined;
}

/** Tools a run allows without asking: the platform tools and the agent's Bash rules (#26). */
export const allowed = (input: Pick<RunInput, 'platformToken' | 'allowedTools'>) => [
  ...(input.platformToken ? ['mcp__crewfloor'] : []),
  ...(input.allowedTools ?? []),
];
