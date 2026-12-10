/**
 * The public demo's fake runner: it speaks the host runner's protocol (`/api/v1/runner/*`, the
 * RUNNER_TOKEN bearer) but plays scripted events instead of starting Claude or Codex. It never
 * reads a key, a repository or a file; see scenarios.ts.
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { rng, scenario, type DemoProvider } from './scenarios.js';

const commandSchema = z.object({
  id: z.guid(),
  runId: z.guid().nullable(),
  type: z.string(),
  payload: z.record(z.string(), z.unknown()),
});
const launchSchema = z.object({
  id: z.guid(),
  provider: z.string(),
  prompt: z.string(),
  path: z.string(),
  model: z.string().default(''),
  effort: z.string().nullable().optional(),
});

const defaultModel: Record<DemoProvider, string> = {
  claude: 'claude-sonnet-5-5',
  codex: 'gpt-6.2-sol',
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface FakeRunnerOptions {
  api: string;
  token: string;
  /** Divides every scripted delay: 1 is real time, 20 plays a run in a few seconds. */
  speed?: number;
  /** Share of runs that stop once for a permission, as an "ask" permission would. */
  approvalRate?: number;
  /** Share of runs that end failed, so the board shows blocked work and retries. */
  failRate?: number;
}

export class FakeRunner {
  speed: number;
  approvalRate: number;
  failRate: number;
  private readonly sourceId = `demo-runner:${randomUUID()}`;
  private sequence = 0;
  private stopped = false;
  private credentialRefs: string[] = [];
  private readonly active = new Map<string, AbortController>();
  private readonly decisions = new Map<string, (allow: boolean) => void>();

  constructor(private readonly options: FakeRunnerOptions) {
    this.speed = options.speed ?? 1;
    this.approvalRate = options.approvalRate ?? 0;
    this.failRate = options.failRate ?? 0;
  }

  get activeRuns() {
    return this.active.size;
  }

  private async call(endpoint: string, body?: unknown) {
    const response = await fetch(`${this.options.api}/api/v1/runner/${endpoint}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${this.options.token}`,
        'Content-Type': 'application/json',
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`Runner API ${endpoint}: ${response.status}`);
    return response.json();
  }

  /** One event, retried three times; a run whose events cannot be delivered is abandoned. */
  private async emit(runId: string, type: string, data: Record<string, unknown>) {
    const event = {
      id: randomUUID(),
      runId,
      sourceId: this.sourceId,
      sequence: this.sequence++,
      type,
      data,
      at: new Date().toISOString(),
    };
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.call('events', [event]);
      } catch (e) {
        if (attempt >= 3) throw e;
        await sleep(1000 * attempt);
      }
    }
  }

  private async heartbeat() {
    const providers = {
      claude: { installed: true, ready: true, version: 'demo', authentication: 'Simulated' },
      codex: { installed: true, ready: true, version: 'demo', authentication: 'Simulated' },
    };
    const reply = await this.call('heartbeat', {
      protocolVersion: 1,
      providers,
      activeRunIds: [...this.active.keys()],
      connections: Object.fromEntries(this.credentialRefs.map((ref) => [ref, true])),
      projectRoots: ['/demo'],
      errors: [],
    });
    const refs = z.array(z.string()).safeParse(reply?.credentialRefs);
    this.credentialRefs = refs.success ? refs.data : [];
  }

  private async play(raw: Record<string, unknown>) {
    const input = launchSchema.parse(raw);
    const provider: DemoProvider = input.provider === 'codex' ? 'codex' : 'claude';
    const controller = new AbortController();
    this.active.set(input.id, controller);
    try {
      const approval = rng(`${input.id}:approval`).chance(this.approvalRate);
      const fail = !approval && rng(`${input.id}:fail`).chance(this.failRate);
      const steps = scenario(
        {
          runId: input.id,
          provider,
          model: input.model || defaultModel[provider],
          // The goal line the API puts first is context, not the task's title.
          prompt: input.prompt.replace(/^Goal:.*\n\n/, ''),
          path: input.path,
          effort: input.effort,
        },
        { approval, fail },
      );
      for (const step of steps) {
        await sleep(step.delayMs / this.speed);
        if (controller.signal.aborted) break;
        await this.emit(input.id, step.type, step.data);
        if (step.type === 'approval') {
          const approvalId = String(step.data.approvalId);
          const allow = await new Promise<boolean>((resolve) => {
            this.decisions.set(approvalId, resolve);
            controller.signal.addEventListener('abort', () => resolve(false), { once: true });
          });
          this.decisions.delete(approvalId);
          if (controller.signal.aborted) break;
          await this.emit(input.id, 'status', { status: 'running' });
          if (!allow)
            await this.emit(input.id, 'message', {
              text: 'Understood: I left the branch local. Everything else is done.',
              delta: false,
            });
        }
      }
      if (controller.signal.aborted && !this.stopped)
        await this.emit(input.id, 'status', { status: 'cancelled' });
    } finally {
      this.active.delete(input.id);
    }
  }

  private async execute(raw: unknown) {
    const command = commandSchema.parse(raw);
    await this.call(`commands/${command.id}/ack`, {});
    if (command.type === 'launch')
      void this.play(command.payload).catch((e: Error) =>
        console.error(`Demo run ${command.runId} stopped: ${e.message}`),
      );
    else if (command.type === 'cancel') {
      const runId = z.guid().safeParse(command.payload.runId);
      if (runId.success) this.active.get(runId.data)?.abort();
    } else if (command.type === 'approval') {
      const approvalId = String(command.payload.approvalId);
      this.decisions.get(approvalId)?.(command.payload.decision === 'allow');
    }
    // Every other command (discovery, observation, backups…) is acknowledged and does nothing.
  }

  /** Heartbeat and command loop until stop(). A failed beat is logged and tried again. */
  async start() {
    while (!this.stopped) {
      try {
        await this.heartbeat();
        const commands = z.array(z.unknown()).parse(await this.call('commands'));
        for (const command of commands)
          await this.execute(command).catch((e: Error) =>
            console.error(`Demo runner command failed: ${e.message}`),
          );
      } catch (e) {
        console.error(`Demo runner: ${(e as Error).message}`);
      }
      await sleep(2000);
    }
  }

  /** Stops the loop and cancels what is playing (a reset follows). */
  stop() {
    this.stopped = true;
    for (const controller of this.active.values()) controller.abort();
  }
}
