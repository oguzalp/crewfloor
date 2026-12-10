import { z } from 'zod';
import { redact, type AdapterContext, type AgentAdapter, type RunInput } from '@crewfloor/shared';
import { BudgetStop } from './claude-events.js';
import { OPENROUTER_ANTHROPIC_URL, resolveSecret, runMcpServers } from './config.js';
import { createReasoningLookup } from './openrouter-models.js';
import { connectTools, runToolCall } from './openrouter-tools.js';
import { parseReply, safeJson } from './tracker-http.js';

// shortcut: a fixed turn cap; a per-run turn cap arrives with the budgets work (ARCHITECTURE Part 2).
export const MAX_TURNS = 50;
const REQUEST_TIMEOUT_MS = 300_000;
const SYSTEM_PREAMBLE = 'You have no file system or shell; use only the tools provided.';

const count = z.number().int().nonnegative();
const completionSchema = z.object({
  model: z.string(),
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullable(),
        message: z
          .object({
            content: z.string().nullable().optional(),
            tool_calls: z
              .array(
                z.object({
                  id: z.string(),
                  type: z.literal('function'),
                  function: z.object({ name: z.string(), arguments: z.string() }),
                }),
              )
              .optional(),
          })
          // Kept as returned (for example reasoning details) when the turn is sent back.
          .passthrough(),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: count,
      completion_tokens: count,
      prompt_tokens_details: z
        .object({ cached_tokens: count.optional(), cache_write_tokens: count.optional() })
        .nullish(),
      cost: z.number().nonnegative().optional(),
    })
    .nullish(),
});
type Completion = z.infer<typeof completionSchema>;
const errorBodySchema = z.object({ error: z.object({ message: z.string() }) });

type ModelUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  costUSD?: number;
};

/** Stable first (preamble, instructions, skills) so providers that cache prefixes can reuse it. */
export function systemMessage(input: RunInput) {
  const skills = input.skills.map((s) => `## ${s.slug}\n${s.content}`);
  return [SYSTEM_PREAMBLE, input.instructions, ...skills].filter(Boolean).join('\n\n');
}

/** Adds one response to the run's cumulative usage, keyed by the model OpenRouter actually used. */
function addUsage(totals: Record<string, ModelUsage>, body: Completion) {
  const u = body.usage!;
  const cached = u.prompt_tokens_details?.cached_tokens ?? 0;
  const written = u.prompt_tokens_details?.cache_write_tokens ?? 0;
  const t = (totals[body.model] ??= {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
  });
  t.inputTokens += Math.max(0, u.prompt_tokens - cached - written);
  t.outputTokens += u.completion_tokens;
  t.cacheReadInputTokens += cached;
  t.cacheCreationInputTokens += written;
  if (u.cost !== undefined) t.costUSD = (t.costUSD ?? 0) + u.cost;
}

function endpoint(input: RunInput) {
  const c = input.connection;
  if (c?.kind !== 'openrouter_key')
    throw new Error(`Connection "${c?.name ?? 'OpenRouter'}" is not configured on this host`);
  const key = resolveSecret(c);
  const base = (c.baseUrl ?? OPENROUTER_ANTHROPIC_URL).replace(/\/+$/, '');
  return { base, url: `${base}/v1/chat/completions`, key };
}

export function createOpenRouterAdapter(request: typeof fetch = fetch): AgentAdapter {
  const supportsReasoning = createReasoningLookup(request);

  /** The level sent as `reasoning.effort`, or null when none is asked for or the model lacks it. */
  async function appliedEffort(
    input: RunInput,
    target: ReturnType<typeof endpoint>,
    signal: AbortSignal,
  ) {
    if (!input.effort) return null;
    return (await supportsReasoning(target, input.model, signal)) ? input.effort : null;
  }

  async function complete(
    { url, key }: { url: string; key: string },
    body: Record<string, unknown>,
    signal: AbortSignal,
  ) {
    // One line, without the key; nothing is ever retried, so an uncertain request is never repeated.
    const fail = (text: string) =>
      new Error(redact(text.split(key).join('[REDACTED]')).split('\n')[0].slice(0, 500));
    let res: Response;
    try {
      res = await request(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      });
    } catch (e) {
      if (signal.aborted) throw new Error('Cancelled', { cause: e });
      if (e instanceof Error && e.name === 'TimeoutError')
        throw fail(`OpenRouter did not answer within ${REQUEST_TIMEOUT_MS / 1000} s`);
      throw fail(`OpenRouter request failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    const json = safeJson(await res.text().catch(() => ''));
    if (!res.ok) {
      const detail = errorBodySchema.safeParse(json);
      throw fail(`OpenRouter ${res.status}: ${detail.success ? detail.data.error.message : ''}`);
    }
    return parseReply('OpenRouter', completionSchema, json, 'completion');
  }

  async function loop(
    input: RunInput,
    context: AdapterContext,
    tools: Awaited<ReturnType<typeof connectTools>>,
  ) {
    const target = endpoint(input);
    const effort = await appliedEffort(input, target, context.signal);
    // No provider session exists; the API keeps this event but files no session row for it.
    await context.emit('session', {
      provider: 'openrouter',
      root: true,
      title: input.prompt.slice(0, 120),
      status: 'running',
      evidence: 'provider_event',
      effort: { requested: input.effort ?? null, applied: effort },
      configHash: input.configHash,
    });
    const messages: Record<string, unknown>[] = [
      { role: 'system', content: systemMessage(input) },
      ...(input.history ?? []),
      { role: 'user', content: input.prompt },
    ];
    const totals: Record<string, ModelUsage> = {};
    const cancelled = () => {
      if (context.signal.aborted) throw new Error('Cancelled');
    };
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      cancelled();
      const body = await complete(
        target,
        {
          model: input.model,
          messages,
          ...(effort ? { reasoning: { effort } } : {}),
          ...(tools.definitions.length ? { tools: tools.definitions } : {}),
        },
        context.signal,
      );
      if (body.usage) {
        addUsage(totals, body);
        await context.emit('usage', { modelUsage: totals });
        const spent = Object.values(totals).reduce((sum, t) => sum + (t.costUSD ?? 0), 0);
        if (input.budgetCapUsd !== undefined && spent >= input.budgetCapUsd)
          throw new BudgetStop(`Stopped at the run's budget cap of $${input.budgetCapUsd}`);
      }
      const [{ message, finish_reason }] = body.choices;
      if (message.content) await context.emit('message', { text: message.content, delta: false });
      if (!message.tool_calls?.length) {
        if (finish_reason === 'stop') return;
        throw new Error(`OpenRouter ended with ${finish_reason ?? 'no finish reason'}`);
      }
      messages.push({ ...message, role: 'assistant' });
      let handedOff = false;
      for (const call of message.tool_calls) {
        const reply = await runToolCall(call, tools.byFunction, context);
        cancelled();
        handedOff ||= reply.handedOff;
        messages.push({ role: 'tool', tool_call_id: call.id, content: reply.content });
      }
      // A recorded hand-off ends the run after this turn, without another model call.
      if (handedOff) return;
    }
    throw new Error(`Stopped after ${MAX_TURNS} model turns`);
  }

  return {
    capabilities: {
      launch: true,
      // A chat continues through `input.history`; there is no provider session to resume.
      continue: true,
      cancel: true,
      approvals: true,
      skills: true,
      discovery: false,
      subagents: false,
    },
    async run(input, context) {
      if (context.signal.aborted) throw new Error('Cancelled');
      endpoint(input); // a missing key fails before any MCP server starts or request is sent
      if (input.subagents?.length)
        await context.emit('error', {
          message: 'Subagents do not run on the OpenRouter loop yet',
        });
      const tools = await connectTools(runMcpServers(input), context.signal).catch((e: unknown) => {
        if (context.signal.aborted) throw new Error('Cancelled');
        throw e;
      });
      try {
        await loop(input, context, tools);
      } catch (e) {
        if (context.signal.aborted && !(e instanceof BudgetStop))
          throw new Error('Cancelled', { cause: e });
        throw e;
      } finally {
        await tools.close();
      }
    },
  };
}

export const openrouterAdapter = createOpenRouterAdapter();
