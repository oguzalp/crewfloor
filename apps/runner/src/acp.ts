import {
  ACP_PERMISSION,
  acpAgents,
  type AdapterContext,
  type AgentAdapter,
  type RunInput,
} from '@crewfloor/shared';
import { runMcpServers, type ResolvedMcpServer } from './config.js';
import { acpProfile } from './acp-profiles.js';
import { ACP_PROTOCOL_VERSION, AcpRPC } from './acp-rpc.js';

type Event = { type: any; data: Record<string, unknown> };
const pairs = (values: Record<string, string>) =>
  Object.entries(values).map(([name, value]) => ({ name, value }));

/** A granted MCP server as ACP `session/new` takes it; values travel over stdin, never argv. */
export function acpMcpServer(s: ResolvedMcpServer) {
  if (s.transport === 'http')
    return { type: 'http', name: s.name, url: s.url!, headers: pairs(s.headers) };
  return { name: s.name, command: s.command!, args: s.args, env: pairs(s.env) };
}

/**
 * Maps one `session/update` to Crewfloor events. Thoughts and the user's own chunks are left out;
 * `segment` splits the agent's text into one message per stretch between tool calls.
 */
export function acpEvents(
  update: any,
  sessionId: string,
  segment: number,
  breakBefore = false,
): Event[] {
  const kind = update?.sessionUpdate;
  if (kind === 'agent_message_chunk' && update.content?.type === 'text')
    return [
      {
        type: 'message',
        data: {
          // Text after a tool call starts a new paragraph, so the stretches do not run together.
          text: (breakBefore ? '\n\n' : '') + update.content.text,
          itemId: update.messageId ?? `${sessionId}:${segment}`,
          nativeId: sessionId,
          delta: true,
        },
      },
    ];
  if (kind === 'tool_call' || kind === 'tool_call_update') {
    const done = update.status === 'completed' || update.status === 'failed';
    if (kind === 'tool_call_update' && !done) return [];
    return [
      {
        type: 'tool',
        data: {
          phase: kind === 'tool_call' && !done ? 'started' : 'completed',
          id: update.toolCallId,
          name: update.title ?? update.kind ?? 'tool',
          title: update.title,
          kind: update.kind,
          status: update.status,
          ...(update.rawInput !== undefined ? { input: update.rawInput } : {}),
          ...(update.rawOutput !== undefined ? { output: update.rawOutput } : {}),
        },
      },
    ];
  }
  if (kind === 'plan')
    return [{ type: 'tool', data: { phase: 'completed', name: 'Plan', ...update } }];
  return [];
}

const count = (x: unknown) => (typeof x === 'number' && x >= 0 ? Math.round(x) : 0);
const optional = (x: unknown) => (typeof x === 'number' && x >= 0 ? Math.round(x) : null);

/** Picks the permission option for a decision; never an `allow_always` that would outlive the run. */
export function permissionOutcome(options: any[], yes: boolean) {
  const kind = yes ? 'allow_once' : 'reject_once';
  const chosen =
    options.find((o) => o?.kind === kind) ??
    (yes ? undefined : options.find((o) => o?.kind === 'reject_always'));
  return chosen
    ? { outcome: { outcome: 'selected', optionId: chosen.optionId } }
    : { outcome: { outcome: 'cancelled' } };
}

/** #114: one run of an ACP coding agent (OpenCode first) in the run's worktree. */
export const acpAdapter: AgentAdapter = {
  capabilities: {
    launch: true,
    continue: true,
    cancel: true,
    approvals: true,
    skills: false,
    discovery: false,
    subagents: false,
  },
  async run(input: RunInput, context: AdapterContext) {
    const profile = acpProfile(input.acpAgent);
    // D2 (#114): ACP permission requests are advisory, so unattended steps wait for proof.
    if (input.unattended && !acpAgents[profile.id].unattended)
      throw new Error(
        `${profile.label} runs attended only for now: its refusals are not proven binding, so an unattended workflow step cannot use it`,
      );
    const servers = runMcpServers(input);
    const rpc = new AcpRPC(
      profile.label,
      profile.command,
      profile.args,
      profile.env(input),
      input.path,
    );
    let sessionId = '';
    let segment = 0;
    // The last segment that has had text; its first chunk opens a paragraph.
    let written = -1;
    let replaying = false;
    let cost: number | null = null;
    let chain = Promise.resolve();
    rpc.onRequest = async (method, p) => {
      if (method !== 'session/request_permission')
        throw new Error(`${profile.label} asked for ${method}, which Crewfloor does not offer`);
      const call = p?.toolCall ?? {};
      const yes = await context.approve({
        method: ACP_PERMISSION,
        kind: call.kind,
        title: call.title,
        toolCallId: call.toolCallId,
        input: call.rawInput ?? {},
        locations: Array.isArray(call.locations) ? call.locations : [],
      });
      if (context.signal.aborted) return { outcome: { outcome: 'cancelled' } };
      return permissionOutcome(Array.isArray(p?.options) ? p.options : [], yes);
    };
    rpc.onNotification = (method, p) => {
      if (method !== 'session/update' || replaying || p?.sessionId !== sessionId) return;
      const update = p.update;
      if (update?.sessionUpdate === 'tool_call') segment++;
      const first = update?.sessionUpdate === 'agent_message_chunk' && written !== segment;
      // A paragraph break only between stretches of text, never before the first one.
      const breakBefore = first && written >= 0;
      if (first) written = segment;
      if (update?.sessionUpdate === 'usage_update' && update.cost?.currency === 'USD')
        cost = Number(update.cost.amount);
      chain = chain
        .then(async () => {
          for (const e of acpEvents(update, sessionId, segment, breakBefore))
            await context.emit(e.type, e.data);
        })
        .catch(() => {});
    };
    const abort = () => {
      if (sessionId) rpc.notify('session/cancel', { sessionId });
      setTimeout(() => rpc.close(), 3000).unref();
    };
    context.signal.addEventListener('abort', abort, { once: true });
    try {
      const init = await rpc.request('initialize', {
        protocolVersion: ACP_PROTOCOL_VERSION,
        // No delegated file system or terminal: the agent works in the worktree under its own
        // rules, which the profile pins to `ask` so every call reaches Crewfloor.
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'crewfloor', title: 'Crewfloor', version: '1.1.0' },
      });
      const caps = init?.agentCapabilities ?? {};
      const mcpServers = servers
        .filter((s) => s.transport !== 'http' || caps.mcpCapabilities?.http)
        .map(acpMcpServer);
      for (const s of servers.filter((x) => x.transport === 'http' && !caps.mcpCapabilities?.http))
        await context.emit('error', {
          message: `MCP server ${s.name}: ${profile.label} takes stdio servers only`,
        });
      const where = { cwd: input.path, mcpServers };
      let session: any;
      if (input.sessionId) {
        sessionId = input.sessionId;
        if (caps.sessionCapabilities?.resume)
          session = await rpc.request('session/resume', { ...where, sessionId });
        else if (caps.loadSession) {
          // session/load replays the history as updates; the earlier runs already show it.
          replaying = true;
          session = await rpc.request('session/load', { ...where, sessionId }, 120000);
          replaying = false;
        } else throw new Error(`${profile.label} cannot continue a session`);
      } else {
        session = await rpc.request('session/new', where).catch((e) => {
          if (e.code === -32000)
            throw new Error(
              `${profile.label} needs a sign-in: choose a connection or sign in to ${profile.label} on this host`,
            );
          throw e;
        });
        sessionId = session.sessionId;
      }
      const options: any[] = Array.isArray(session?.configOptions) ? session.configOptions : [];
      const effortOption = options.find(
        (o) => o?.id === 'effort' || o?.category === 'thought_level',
      );
      let applied: string | null = null;
      if (input.effort && effortOption) {
        await rpc.request('session/set_config_option', {
          sessionId,
          configId: effortOption.id,
          value: input.effort,
        });
        applied = input.effort;
      }
      await context.emit('session', {
        nativeId: sessionId,
        provider: 'acp',
        agent: profile.id,
        root: true,
        title: input.prompt.slice(0, 120),
        path: input.path,
        status: 'running',
        evidence: 'provider_event',
        effort: { requested: input.effort ?? null, applied },
        configHash: input.configHash,
      });
      if (context.signal.aborted) throw new Error('Cancelled');
      // ACP has no portable system prompt yet: a new session gets the instructions first.
      const text =
        !input.sessionId && input.instructions
          ? `${input.instructions}\n\n---\n\n${input.prompt}`
          : input.prompt;
      const result = await rpc.request(
        'session/prompt',
        { sessionId, prompt: [{ type: 'text', text }] },
        null,
      );
      await chain;
      const usage = result?.usage;
      if (usage || cost !== null)
        await context.emit('usage', {
          // Per run, not per session: turns are summed here, so no earlier run is subtracted.
          acp: {
            sessionId: `${sessionId}/${input.id}`,
            model: input.model || profile.id,
            inputTokens: count(usage?.inputTokens),
            outputTokens: count(usage?.outputTokens) + count(usage?.thoughtTokens),
            cacheReadTokens: optional(usage?.cachedReadTokens),
            cacheWriteTokens: optional(usage?.cachedWriteTokens),
            costUsd: cost,
          },
        });
      const stop = result?.stopReason;
      if (stop === 'cancelled' && context.signal.aborted) return;
      if (stop !== 'end_turn')
        throw new Error(`${profile.label} stopped: ${stop ?? 'unknown reason'}`);
    } finally {
      context.signal.removeEventListener('abort', abort);
      rpc.onExit = () => {};
      rpc.close();
    }
  },
};
