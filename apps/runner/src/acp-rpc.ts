import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';

/** ACP protocol version this client speaks (agentclientprotocol.com, v1). */
export const ACP_PROTOCOL_VERSION = 1;

/**
 * #114: one Agent Client Protocol connection: JSON-RPC 2.0, one message per line over the agent's
 * stdio. The agent is a child process in the run's worktree; its stderr is kept for errors only.
 */
export class AcpRPC {
  child: ChildProcessWithoutNullStreams;
  counter = 0;
  pending = new Map<
    number,
    { resolve: (x: any) => void; reject: (e: Error) => void; timer?: NodeJS.Timeout }
  >();
  onNotification: (method: string, params: any) => void = () => {};
  onRequest: (method: string, params: any) => Promise<any> = async (method) => {
    throw new Error(`Unsupported ACP request: ${method}`);
  };
  onExit: (error: Error) => void = () => {};
  constructor(
    readonly label: string,
    command: string,
    args: string[],
    env: NodeJS.ProcessEnv,
    cwd: string,
  ) {
    this.child = spawn(command, args, { stdio: 'pipe', env, cwd });
    // A write after the agent exited fails with EPIPE; the exit handler reports it.
    this.child.stdin.on('error', () => {});
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      let message: any;
      try {
        message = JSON.parse(line);
      } catch {
        return; // Agents may log plain text on stdout; only JSON-RPC lines count.
      }
      this.receive(message);
    });
    let stderr = '';
    this.child.stderr.on('data', (d) => {
      stderr = (stderr + d.toString()).slice(-4000);
    });
    this.child.on('error', (e) =>
      this.fail(
        (e as NodeJS.ErrnoException).code === 'ENOENT'
          ? new Error(`${label} is not installed on this host (${command} not found)`)
          : e,
      ),
    );
    this.child.on('exit', () =>
      this.fail(new Error(`${label} exited` + (stderr ? `: ${stderr.slice(-500)}` : ''))),
    );
  }
  receive(m: any) {
    if (!m || typeof m !== 'object') return;
    if (typeof m.method === 'string') {
      if (m.id !== undefined && m.id !== null)
        void this.onRequest(m.method, m.params)
          .then((result) => this.send({ id: m.id, result: result ?? null }))
          .catch((e) => this.send({ id: m.id, error: { code: -32603, message: e.message } }));
      else this.onNotification(m.method, m.params);
      return;
    }
    const p = this.pending.get(m.id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(m.id);
    if (m.error) p.reject(Object.assign(new Error(m.error.message), { code: m.error.code }));
    else p.resolve(m.result);
  }
  send(data: Record<string, unknown>) {
    if (!this.child.stdin.destroyed)
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n');
  }
  notify(method: string, params: unknown) {
    this.send({ method, params });
  }
  /** `timeoutMs` null waits as long as the agent works (a prompt turn). */
  request(method: string, params: unknown = {}, timeoutMs: number | null = 60000) {
    const id = ++this.counter;
    return new Promise<any>((resolve, reject) => {
      const timer =
        timeoutMs === null
          ? undefined
          : setTimeout(() => {
              this.pending.delete(id);
              reject(new Error(`${this.label} ${method} timed out`));
            }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ id, method, params });
    });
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
