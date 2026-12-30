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
  demoChats,
  demoConnections,
  demoDepartments,
  demoGoals,
  demoNotes,
  demoProjects,
  demoSchedules,
  demoWorkflows,
  workflowSteps,
  type DemoTask,
} from './seed-data.js';
import { stories } from './stories.js';

const DEMO_OWNER = 'demo-owner';
type Row = Record<string, any>;
type TaskItem = Omit<DemoTask, 'start'>;
const priorities = ['urgent', 'high', 'medium', 'low', 'none'];
const finished = ['completed', 'failed', 'cancelled', 'interrupted'];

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
  workflows: Map<string, Row>;
  /** Task id → what the seed says about it. */
  items: Map<string, TaskItem>;
  /** Title → the newest task with it. */
  titles: Map<string, string>;
}

const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** Builds the workspace from seed-data.ts. Returns ids by seed key. */
export async function seedWorld(client: DemoClient): Promise<DemoWorld> {
  const world: DemoWorld = {
    agents: new Map(),
    projects: new Map(),
    goals: new Map(),
    workflows: new Map(),
    items: new Map(),
    titles: new Map(),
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
  // The office draws six departments, so the ones this team does not have make room.
  for (const d of existing.filter((x) => !demoDepartments.some((name) => name === x.name)))
    await client.call('DELETE', `/departments/${d.id}`);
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
  const agentId = (key: string) => world.agents.get(key)!.id as string;
  const projectId = (key: string) => world.projects.get(key)!.id as string;
  for (const w of demoWorkflows)
    world.workflows.set(
      w.key,
      await client.call('POST', '/workflows', {
        name: w.name,
        projectId: projectId(w.project),
        enabled: true,
        steps: workflowSteps(w.key, agentId),
      }),
    );
  for (const n of demoNotes)
    await client.call('POST', `/agents/${agentId(n.agent)}/notes`, {
      projectId: projectId(n.project),
      text: n.text,
    });
  for (const s of demoSchedules)
    await client.call('POST', '/schedules', {
      name: s.name,
      kind: 'cron',
      cron: s.cron,
      launch: { projectId: projectId(s.project), agentId: agentId(s.agent), prompt: s.task },
      taskTemplate: { title: s.task, brief: stories[s.task]!.brief },
    });
  return world;
}

/** Files one task for the board, with what it depends on and its first comment. */
export async function fileTask(
  client: DemoClient,
  world: DemoWorld,
  item: TaskItem,
  status: 'new' | 'blocked' = 'new',
) {
  const row = await client.call<Row>('POST', '/tasks', {
    title: item.title,
    description: stories[item.title]!.brief,
    status,
    priority: item.priority,
    labels: item.labels,
    goalId: item.goal ? world.goals.get(item.goal)!.id : null,
  });
  const refs = dependencies(world, item);
  if (refs.length) await client.call('PUT', `/tasks/${row.id}/dependencies`, { refs });
  if (item.comment)
    await client.call('POST', `/tasks/${row.id}/comments`, {
      id: randomUUID(),
      body: item.comment,
    });
  world.items.set(row.id, item);
  world.titles.set(item.title, row.id);
  return row;
}

const dependencies = (world: DemoWorld, item: TaskItem) =>
  (item.dependsOn ?? []).flatMap((title) => world.titles.get(title) ?? []);

/** Starts a task's workflow, or its agent as "Run with agent" on the board does. */
export function startTask(client: DemoClient, world: DemoWorld, taskId: string) {
  const item = world.items.get(taskId)!;
  if (item.workflow)
    return client.call('POST', `/workflows/${world.workflows.get(item.workflow)!.id}/instances`, {
      taskId,
    });
  return client.call(
    'POST',
    '/runs',
    {
      projectId: world.projects.get(item.project)!.id,
      taskId,
      agentId: world.agents.get(item.agent)!.id,
      // The title alone, so run lists read like the board; the brief is on the task.
      prompt: item.title,
      ...(item.planFirst ? { planFirst: true } : {}),
    },
    { 'Idempotency-Key': randomUUID() },
  );
}

/** Plays the demo's chats message by message. Returns their conversation ids. */
export async function playChats(client: DemoClient, world: DemoWorld) {
  const key = () => ({ 'Idempotency-Key': randomUUID() });
  const chat = async ({ agent, project, messages }: (typeof demoChats)[number]) => {
    const [first, ...rest] = messages;
    const { conversation } = await client.call<{ conversation: Row }>(
      'POST',
      '/conversations',
      {
        agentId: world.agents.get(agent)!.id,
        projectId: world.projects.get(project)!.id,
        prompt: first,
      },
      key(),
    );
    const url = `/conversations/${conversation.id}`;
    const answered = () =>
      until(async () => {
        const { turns } = await client.call('GET', url);
        return finished.includes(turns.at(-1)?.status);
      });
    await answered();
    for (const prompt of rest) {
      await client.call('POST', `${url}/messages`, { prompt }, key());
      await answered();
    }
    return conversation.id as string;
  };
  return Promise.all(demoChats.map(chat));
}

/** Waits for a check, for ten minutes at most: the demo goes on without what is missing. */
export async function until(check: () => Promise<boolean>) {
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline && !(await check()))
    await new Promise((resolve) => setTimeout(resolve, 1000));
}

/** Remembers since when each id is in a state, and forgets it when it leaves. */
class Since {
  private at = new Map<string, number>();
  /** The ids that have been there for `ms`. */
  due(ids: string[], now: number, ms: number) {
    this.at = new Map(ids.map((id) => [id, this.at.get(id) ?? now]));
    return ids.filter((id) => now - this.at.get(id)! >= ms);
  }
}

/** Plays the people around the agents; `tick()` is one look at the workspace. */
export class DemoDriver {
  private backlog = 0;
  private lastStart = 0;
  private readonly review = new Since();
  private readonly approval = new Since();
  private readonly blocked = new Since();

  constructor(
    private readonly client: DemoClient,
    private readonly world: DemoWorld,
    private readonly options: {
      maxActive: number;
      reviewMs: number;
      approvalMs: number;
      /** At least this long between two starts, so a day's runs stay within the budgets. */
      startMs: number;
    },
  ) {}

  /**
   * Someone answers a waiting permission after a while; one in five is denied. A workflow's card
   * is always allowed, and a plan (#188) stays open, so that every visitor finds one to read.
   */
  async answerApprovals(approvals: Row[], now = Date.now(), ms = this.options.approvalMs) {
    const open = approvals.filter((a) => a.request?.kind !== 'plan');
    for (const id of this.approval.due(
      open.map((a) => a.id),
      now,
      ms,
    )) {
      const { request } = open.find((a) => a.id === id)!;
      const deny = request?.kind !== 'workflow' && id.charCodeAt(0) % 5 === 0;
      await this.client.call('POST', `/approvals/${id}`, { decision: deny ? 'deny' : 'allow' });
    }
  }

  /** A person accepts reviewed work: its files first, then the task. */
  async accept(taskId: string) {
    const { items } = await this.client.call('GET', `/tasks/${taskId}/deliverables`);
    for (const file of items as Row[])
      if (file.latest && file.state === 'waiting')
        await this.client.call('POST', `/deliverables/${file.id}/decision`, {
          decision: 'approve',
        });
    await this.client.call('PATCH', `/tasks/${taskId}`, { status: 'done' });
  }

  async tick(now = Date.now()) {
    const state = await this.client.call('GET', '/state');
    const tasks: Row[] = state.tasks;
    const runs: Row[] = state.runs;
    await this.answerApprovals(state.approvals, now);

    // A workflow moves its own tasks; the person decides about all others.
    const mine = tasks.filter((t) => !this.world.items.get(t.id)?.workflow);
    const inStatus = (status: string) => mine.filter((t) => t.status === status).map((t) => t.id);
    for (const id of this.review.due(inStatus('review'), now, this.options.reviewMs))
      await this.accept(id);

    // A failed run's task is retried after a while, as a lead would. A task blocked from the
    // start (waiting on legal) has no run and stays blocked.
    const failed = inStatus('blocked').filter((id) => runs.some((r) => r.taskId === id));
    for (const id of this.blocked.due(failed, now, this.options.reviewMs))
      await this.client.call('PATCH', `/tasks/${id}`, { status: 'new' });

    const ready = this.ready(tasks);
    await this.startNext(ready, runs, now);
    // The board never runs dry: file the next backlog item when few tasks can start.
    if (ready.length < 4) await this.fileNext(tasks);
  }

  /** New tasks whose dependencies are done, by priority and then by age. */
  private ready(tasks: Row[]) {
    const open = new Set(tasks.filter((t) => t.status !== 'done').map((t) => t.id));
    return [...tasks]
      .reverse()
      .filter((t) => {
        const item = this.world.items.get(t.id);
        return (
          t.status === 'new' && item && !dependencies(this.world, item).some((id) => open.has(id))
        );
      })
      .sort((a, b) => priorities.indexOf(a.priority) - priorities.indexOf(b.priority));
  }

  /** Keeps the floor busy: starts the first ready task whose agent is free. */
  private async startNext(ready: Row[], runs: Row[], now: number) {
    const active = runs.filter((r) => !finished.includes(r.status));
    if (active.length >= this.options.maxActive) return;
    if (active.length && now - this.lastStart < this.options.startMs) return;
    const busy = new Set(active.map((r) => r.agentId));
    const next = ready.find(
      (t) => !busy.has(this.world.agents.get(this.world.items.get(t.id)!.agent)!.id),
    );
    if (!next) return;
    this.lastStart = now;
    await startTask(this.client, this.world, next.id);
  }

  /** Files the next backlog item; the finished task of its last time makes room for it. */
  private async fileNext(tasks: Row[]) {
    for (let i = 0; i < demoBacklog.length; i++) {
      const item = demoBacklog[this.backlog++ % demoBacklog.length]!;
      const before = tasks.find((t) => t.id === this.world.titles.get(item.title));
      if (before && before.status !== 'done') continue;
      if (before) await this.client.call('POST', `/tasks/${before.id}/archive`);
      await fileTask(this.client, this.world, item);
      return;
    }
  }
}
