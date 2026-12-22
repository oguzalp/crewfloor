/**
 * The public demo's "team lead": an owner session that builds the fictional workspace through the
 * real API, then keeps it moving (starts runs, answers approvals, merges reviewed work, files new
 * tasks). Visitors only watch; see docs/DEPLOYMENT.md, "Public demo".
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { DEMO_GUEST } from '../config.js';
import {
  demoAgents,
  demoBacklog,
  demoConnections,
  demoDepartments,
  demoGoals,
  demoProjects,
  taskBrief,
  type DemoTask,
} from './seed-data.js';

const DEMO_OWNER = 'demo-owner';
type Row = Record<string, any>;

export class DemoClient {
  private cookie = '';
  constructor(private readonly base: string) {}

  async call<T = any>(method: string, url: string, body?: unknown, headers = {}): Promise<T> {
    const response = await fetch(`${this.base}/api/v1${url}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        // The API's CSRF check: a cookie write must say it comes from the app itself.
        'Sec-Fetch-Site': 'same-origin',
        ...(this.cookie && { Cookie: this.cookie }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    if (cookie && !this.cookie) this.cookie = cookie;
    if (!response.ok)
      throw new Error(`${method} ${url}: ${response.status} ${await response.text()}`);
    return response.status === 204 ? (null as T) : response.json();
  }

  /**
   * First-time setup of a freshly reset workspace: an owner with a random password nobody keeps
   * (this process holds its session), and the shared `guest` viewer that visitors are signed in as.
   */
  async setUp(appToken: string) {
    await this.call('POST', '/auth/setup', {
      appToken,
      username: DEMO_OWNER,
      password: randomBytes(24).toString('base64url'),
    });
    const { link } = await this.call<{ link: string }>('POST', '/invites', { role: 'viewer' });
    const token = link.split('/invite/')[1];
    await new DemoClient(this.base).call('POST', `/auth/invite/${token}`, {
      username: DEMO_GUEST,
      password: randomBytes(24).toString('base64url'),
    });
  }
}

export interface DemoWorld {
  agents: Map<string, Row>;
  projects: Map<string, Row>;
  goals: Map<string, Row>;
  /** Task id → the agent and project that work on it. */
  owners: Map<string, { agent: string; project: string }>;
}

const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Builds the workspace from seed-data.ts. Returns ids by seed key. */
export async function seedWorld(client: DemoClient): Promise<DemoWorld> {
  const world: DemoWorld = {
    agents: new Map(),
    projects: new Map(),
    goals: new Map(),
    owners: new Map(),
  };
  const connections = new Map<string, Row>();
  for (const c of demoConnections)
    connections.set(
      c.key,
      await client.call('POST', '/connections', {
        name: c.name,
        kind: c.kind,
        credentialRef: c.credentialRef,
      }),
    );
  for (const p of demoProjects)
    world.projects.set(
      p.key,
      await client.call('POST', '/projects', { name: p.name, path: p.path }),
    );
  const existing: Row[] = await client.call('GET', '/departments');
  const departments = new Map<string, string>();
  for (const [i, name] of demoDepartments.entries())
    departments.set(
      name,
      existing.find((d) => d.name === name)?.id ??
        (await client.call('POST', '/departments', { name, sort: i * 10 })).id,
    );
  // Managers first, so reportsTo can point at them.
  for (const a of [...demoAgents].sort((x, y) => Number(!!x.reportsTo) - Number(!!y.reportsTo)))
    world.agents.set(
      a.key,
      await client.call('POST', '/agents', {
        name: a.name,
        role: a.role,
        departmentId: departments.get(a.department),
        reportsTo: a.reportsTo ? world.agents.get(a.reportsTo)!.id : null,
        runtime: a.runtime,
        connectionId: connections.get(a.runtime === 'codex' ? 'codex' : 'anthropic')!.id,
        model: a.model,
        effort: a.effort,
        avatarColor: a.color,
        instructions: a.instructions,
        maxConcurrentRuns: 1,
      }),
    );
  for (const g of demoGoals)
    world.goals.set(
      g.key,
      await client.call('POST', '/goals', {
        title: g.title,
        description: g.description,
        targetDate: days(g.days),
        projectId: world.projects.get(g.project)!.id,
      }),
    );
  await client.call('POST', '/budgets', {
    scope: 'workspace',
    scopeId: null,
    period: 'month',
    limitUsd: 400,
    warnPct: 80,
  });
  await client.call('POST', '/budgets', {
    scope: 'agent',
    scopeId: world.agents.get('linus')!.id,
    period: 'month',
    limitUsd: 60,
    warnPct: 75,
  });
  await client.call('PUT', '/settings/concurrency', { maxRuns: 4 }).catch(() => undefined);
  return world;
}

/** Files one task for the board; history and live runs refer to it by id. */
export async function fileTask(
  client: DemoClient,
  world: DemoWorld,
  task: Omit<DemoTask, 'start'>,
  status: 'new' | 'blocked' = 'new',
) {
  const row = await client.call('POST', '/tasks', {
    title: task.title,
    description: taskBrief(),
    status,
    goalId: task.goal ? world.goals.get(task.goal)!.id : null,
  });
  world.owners.set(row.id, {
    agent: world.agents.get(task.agent)!.id,
    project: world.projects.get(task.project)!.id,
  });
  return row as Row;
}

/** Starts the owning agent on a task, as "Run with agent" on the board does. */
export function startRun(client: DemoClient, world: DemoWorld, task: Row) {
  const owner = world.owners.get(task.id)!;
  return client.call<Row>(
    'POST',
    '/runs',
    {
      projectId: owner.project,
      taskId: task.id,
      agentId: owner.agent,
      // The title alone, so run lists read like the board; the brief is on the task.
      prompt: task.title,
    },
    { 'Idempotency-Key': randomUUID() },
  );
}

/** What the live loop does on each tick; returns a line for the log, or null when idle. */
export class DemoDriver {
  private backlog = 0;
  private readonly reviewSince = new Map<string, number>();
  private readonly approvalSince = new Map<string, number>();
  private readonly blockedSince = new Map<string, number>();

  constructor(
    private readonly client: DemoClient,
    private readonly world: DemoWorld,
    private readonly options: { maxActive: number; reviewMs: number; approvalMs: number },
  ) {}

  async tick(now = Date.now()) {
    const state = await this.client.call('GET', '/state');
    const tasks: Row[] = state.tasks;
    const runs: Row[] = state.runs;
    const active = runs.filter((r) =>
      ['queued', 'dispatching', 'running', 'waiting_approval'].includes(r.status),
    );

    // Someone "approves" a waiting permission after a while; one in five is denied.
    for (const approval of state.approvals as Row[]) {
      const since = this.approvalSince.get(approval.id) ?? now;
      this.approvalSince.set(approval.id, since);
      if (now - since < this.options.approvalMs) continue;
      const decision = approval.id.charCodeAt(0) % 5 === 0 ? 'deny' : 'allow';
      await this.client.call('POST', `/approvals/${approval.id}`, { decision });
      this.approvalSince.delete(approval.id);
    }

    // Reviewed work is merged: review → done after a while.
    for (const task of tasks.filter((t) => t.status === 'review')) {
      const since = this.reviewSince.get(task.id) ?? now;
      this.reviewSince.set(task.id, since);
      if (now - since < this.options.reviewMs) continue;
      await this.client.call('PATCH', `/tasks/${task.id}`, { status: 'done' });
      this.reviewSince.delete(task.id);
    }

    // A blocked run's task goes back to the queue, as a lead would retry it.
    // A failed run's task is retried after a while, as a lead would. A task blocked from the
    // start (waiting on legal) has no run and stays blocked.
    for (const task of tasks) {
      if (task.status !== 'blocked' || !runs.some((r) => r.taskId === task.id)) continue;
      const since = this.blockedSince.get(task.id) ?? now;
      this.blockedSince.set(task.id, since);
      if (now - since < this.options.reviewMs) continue;
      await this.client.call('PATCH', `/tasks/${task.id}`, { status: 'new' });
      this.blockedSince.delete(task.id);
    }

    // Keep the floor busy: start the oldest waiting task whose agent is free.
    if (active.length < this.options.maxActive) {
      const busy = new Set(active.map((r) => r.agentId));
      const next = [...tasks]
        .reverse()
        .find(
          (t) =>
            t.status === 'new' &&
            this.world.owners.has(t.id) &&
            !busy.has(this.world.owners.get(t.id)!.agent),
        );
      if (next) await startRun(this.client, this.world, next);
    }

    // The board never runs dry: file the next backlog item when few tasks wait.
    const waiting = tasks.filter((t) => t.status === 'new').length;
    if (waiting < 4) {
      const item = demoBacklog[this.backlog++ % demoBacklog.length];
      await fileTask(this.client, this.world, item);
    }
  }
}
