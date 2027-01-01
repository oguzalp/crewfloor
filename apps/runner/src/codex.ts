import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import {
  hasCommandRules,
  type AgentAdapter,
  type AdapterContext,
  type RunInput,
} from '@crewfloor/shared';
import { platformMcpServer, runnerConfig, providerEnvironment, withRunEnv } from './config.js';
import { codexMcpLaunch, codexPlatformConfig, verifyCodexMcp } from './codex-mcp.js';
export const CODEX_TESTED_VERSION = '0.153.4';
export class CodexRPC {
  child: ChildProcessWithoutNullStreams;
  counter = 0;
  pending = new Map<
    number,
    { resolve: (x: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
  >();
  onNotification: (method: string, params: any) => void = () => {};
  onRequest: (method: string, params: any) => Promise<any> = async () => {
    throw new Error('Unsupported provider request');
  };
  onExit: (error: Error) => void = () => {};
  constructor(configArgs: string[] = [], env = providerEnvironment('codex')) {
    this.child = spawn(runnerConfig.codex, [...configArgs, 'app-server', '--stdio'], {
      stdio: 'pipe',
      env,
    });
    // A write after the app-server exited fails with EPIPE; the exit handler reports it (#50).
    this.child.stdin.on('error', () => {});
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      try {
        this.receive(JSON.parse(line));
      } catch {
        /* Best-effort discovery or cleanup: unavailable sources are skipped. */
      }
    });
    let stderr = '';
    this.child.stderr.on('data', (d) => {
      stderr = (stderr + d.toString()).slice(-4000);
    });
    this.child.on('error', (e) => this.fail(e));
    this.child.on('exit', () =>
      this.fail(new Error('Codex connection closed' + (stderr ? `: ${stderr.slice(-500)}` : ''))),
    );
  }
  receive(m: any) {
    if (m.method) {
      if (m.id !== undefined) {
        void this.onRequest(m.method, m.params)
          .then((result) => this.send({ id: m.id, result }))
          .catch((e) => this.send({ id: m.id, error: { code: -32601, message: e.message } }));
      } else this.onNotification(m.method, m.params);
    } else {
      const p = this.pending.get(m.id);
      if (p) {
        clearTimeout(p.timer);
        this.pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message));
        else p.resolve(m.result);
      }
    }
  }
  send(data: any) {
    if (!this.child.stdin.destroyed) this.child.stdin.write(JSON.stringify(data) + '\n');
  }
  request(method: string, params: unknown = {}) {
    const id = ++this.counter;
    return new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex ${method} timed out`));
      }, 30000);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ id, method, params });
    });
  }
  async initialize() {
    await this.request('initialize', {
      clientInfo: { name: 'crewfloor', title: 'Crewfloor', version: '0.1.0' },
      capabilities: { experimentalApi: false },
    });
    this.send({ method: 'initialized', params: {} });
  }
  fail(e: Error) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(e);
    }
    this.pending.clear();
    this.onExit(e);
  }
  close() {
    this.child.stdin.end();
    this.child.kill('SIGTERM');
  }
}
/** `rootModel` is attached only to the root thread's usage; child models are not reported. */
export function codexEvent(
  method: string,
  p: any,
  rootThreadId?: string,
  rootModel?: string,
): { type: any; data: any }[] {
  if (method === 'item/agentMessage/delta')
    return [
      {
        type: 'message',
        data: { text: p.delta, itemId: p.itemId, nativeId: p.threadId, delta: true },
      },
    ];
  if (method === 'item/completed' && p.item?.type === 'agentMessage') return [];
  if (method === 'item/started' || method === 'item/completed') {
    const item = p.item || {};
    const result: any[] = [
      {
        type: 'tool',
        data: { phase: method.endsWith('started') ? 'started' : 'completed', ...item },
      },
    ];
    if (item.type === 'collabAgentToolCall' || item.type === 'collabAgentSpawn') {
      for (const nativeId of item.receiverThreadIds || []) {
        result.push({
          type: 'session',
          data: {
            nativeId,
            provider: 'codex',
            ...(item.tool === 'spawnAgent' || item.type === 'collabAgentSpawn'
              ? { parentId: item.senderThreadId || p.threadId }
              : {}),
            title: item.prompt || 'Subagent',
            status:
              (
                {
                  pendingInit: 'queued',
                  errored: 'failed',
                  shutdown: 'interrupted',
                  notFound: 'unknown',
                } as Record<string, string>
              )[item.agentsStates?.[nativeId]?.status] ||
              item.agentsStates?.[nativeId]?.status ||
              'unknown',
            evidence: 'provider_event',
          },
        });
      }
    }
    return result;
  }
  if (method === 'thread/tokenUsage/updated')
    return [
      {
        type: 'usage',
        data: {
          ...(p.tokenUsage || p),
          threadId: p.threadId,
          ...(rootModel && p.threadId === rootThreadId ? { model: rootModel } : {}),
        },
      },
    ];
  if (method === 'turn/diff/updated')
    return [{ type: 'artifact', data: { kind: 'diff', text: p.diff } }];
  if (method === 'error')
    return [{ type: 'error', data: { message: p.error?.message || 'Provider error' } }];
  return [];
}
/**
 * #120: Codex runs sandboxed commands without asking under `on-request`, so Run commands and the
 * command rules would not reach them. With rules, or Run commands not Allow, `untrusted` sends every
 * command Codex does not know as safe to Crewfloor first. Launches without an agent keep `on-request`.
 */
export function codexApprovalPolicy(input: Pick<RunInput, 'permissions' | 'commandRules'>) {
  if (!input.permissions) return 'on-request';
  return hasCommandRules(input.commandRules) || input.permissions.bash !== 'allow'
    ? 'untrusted'
    : 'on-request';
}
/**
 * #285: Codex asks before an MCP tool call through an elicitation that it marks itself. Seen in
 * 0.153.4; its tool name stands only in the message. Returned in the shape of a Claude request, so
 * the same rules answer it. An elicitation that a server sends on its own is not one: null.
 */
export function codexToolRequest(method: string, params: any) {
  if (method !== 'mcpServer/elicitation/request') return null;
  if (params?._meta?.codex_approval_kind !== 'mcp_tool_call') return null;
  const tool = /run tool "([^"]+)"/.exec(String(params.message))?.[1] ?? 'tool';
  return {
    toolName: `mcp__${params.serverName}__${tool}`,
    input: params._meta.tool_params ?? {},
  };
}
export const codexAdapter: AgentAdapter = {
  capabilities: {
    launch: true,
    continue: true,
    cancel: true,
    approvals: true,
    skills: true,
    discovery: true,
    subagents: true,
  },
  async run(input: RunInput, context: AdapterContext) {
    // Agent runs get only their granted MCP servers; launches without an agent keep Codex's config.
    const mcp = input.mcpServers ? await codexMcpLaunch(input.mcpServers) : undefined;
    const rpc = new CodexRPC(
      mcp?.args,
      withRunEnv(mcp?.env ?? providerEnvironment('codex'), input),
    );
    let threadId = '';
    let model = '';
    let turnId = '';
    let finish!: (x: any) => void;
    let fail!: (e: Error) => void;
    const done = new Promise<any>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    void done.catch(() => {});
    let chain = Promise.resolve();
    const streamedItems = new Set<string>();
    rpc.onExit = fail;
    rpc.onRequest = async (method, params) => {
      if (
        method === 'item/commandExecution/requestApproval' ||
        method === 'item/fileChange/requestApproval'
      ) {
        const yes = await context.approve({ method, ...params });
        return { decision: yes ? 'accept' : 'decline' };
      }
      const toolCall = codexToolRequest(method, params);
      if (toolCall) {
        const yes = await context.approve(toolCall);
        return { action: yes ? 'accept' : 'decline', content: yes ? {} : null, _meta: null };
      }
      throw new Error(
        `Unsupported interactive request: ${method}. Continue this task with a more explicit prompt.`,
      );
    };
    rpc.onNotification = (method, p) => {
      chain = chain
        .then(async () => {
          if (method === 'item/agentMessage/delta') streamedItems.add(p.itemId);
          if (
            method === 'item/completed' &&
            p.item?.type === 'agentMessage' &&
            !streamedItems.has(p.item.id)
          )
            await context.emit('message', {
              text: p.item.text,
              itemId: p.item.id,
              nativeId: p.threadId,
              delta: false,
            });
          for (const e of codexEvent(method, p, threadId, model))
            await context.emit(e.type, e.data);
          if (p.threadId === threadId && method === 'turn/started') turnId = p.turn.id;
          if (p.threadId === threadId && method === 'turn/completed') finish(p.turn);
        })
        .catch(fail);
    };
    const abort = () => {
      if (threadId && turnId)
        void rpc.request('turn/interrupt', { threadId, turnId }).catch(() => {});
      setTimeout(() => rpc.close(), 1500).unref();
    };
    context.signal.addEventListener('abort', abort, { once: true });
    try {
      await rpc.initialize();
      if (context.signal.aborted) throw new Error('Cancelled');
      const platform = platformMcpServer(input);
      const params = {
        cwd: input.path,
        approvalPolicy: codexApprovalPolicy(input),
        sandbox: input.planFirst ? 'read-only' : 'workspace-write',
        ...(input.model ? { model: input.model } : {}),
        ...(input.instructions ? { developerInstructions: input.instructions } : {}),
        ...(platform ? { config: codexPlatformConfig(platform) } : {}),
      };
      // App Server's thread sandbox enum uses kebab-case; turn policies use tagged objects.
      const result = await rpc.request(input.sessionId ? 'thread/resume' : 'thread/start', {
        ...params,
        ...(input.sessionId ? { threadId: input.sessionId } : {}),
      });
      threadId = result.thread.id;
      // The response's model field is unverified; fall back to the requested model.
      model = result.model || input.model || '';
      await context.emit('session', {
        nativeId: threadId,
        provider: 'codex',
        root: true,
        title: input.prompt.slice(0, 120),
        path: input.path,
        status: 'running',
        evidence: 'provider_event',
        // Sent on turn/start below; Codex may clamp a level the model lacks.
        effort: { requested: input.effort ?? null, applied: input.effort ?? null },
        configHash: input.configHash,
      });
      if (input.mcpServers) {
        const granted = platform ? [...input.mcpServers, platform] : input.mcpServers;
        await verifyCodexMcp((m, p) => rpc.request(m, p), threadId, granted);
      }
      const turn = await rpc.request('turn/start', {
        threadId,
        input: [{ type: 'text', text: input.prompt }],
        cwd: input.path,
        approvalPolicy: codexApprovalPolicy(input),
        // #188: a run that only plans cannot write, whatever command it is allowed.
        sandboxPolicy: input.planFirst
          ? { type: 'readOnly' }
          : { type: 'workspaceWrite', writableRoots: [input.path], networkAccess: false },
        // Per turn, so a resumed thread can change level; omitted keeps the thread's setting.
        ...(input.effort ? { effort: input.effort } : {}),
      });
      turnId = turn.turn.id;
      const resultTurn = await done;
      await chain;
      if (resultTurn.status !== 'completed')
        throw new Error(
          resultTurn.error?.message ||
            `Codex turn did not complete: ${resultTurn.status || 'unknown'}`,
        );
    } finally {
      context.signal.removeEventListener('abort', abort);
      rpc.onExit = () => {};
      rpc.close();
    }
  },
};
export async function discoverCodex(cwd: string | undefined, emit: AdapterContext['emit']) {
  const rpc = new CodexRPC();
  try {
    await rpc.initialize();
    const result = await rpc.request('thread/list', { cwd, limit: 100 });
    for (const t of result.data || [])
      await emit('session', {
        nativeId: t.id,
        provider: 'codex',
        title: t.name || t.preview || 'Codex session',
        path: t.cwd || cwd,
        status: 'unknown',
        evidence: 'history',
        reportedStatus: t.status,
        updatedAt: t.updatedAt,
      });
  } finally {
    rpc.close();
  }
}
