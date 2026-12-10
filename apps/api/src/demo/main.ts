/**
 * `pnpm --filter @crewfloor/api demo`: the public demo's simulator (docs/DEPLOYMENT.md, "Public
 * demo"). Each cycle resets the demo database, builds the fictional workspace through the API,
 * plays a few days of history fast, then keeps the floor moving until the next daily reset.
 * It needs CREWFLOOR_DEMO=true and a database whose name contains "demo".
 */
import { z } from 'zod';
import { config } from '../config.js';
import { closeDatabase } from '../db.js';
import { DemoClient, DemoDriver, fileTask, seedWorld, startRun } from './driver.js';
import { FakeRunner } from './runner.js';
import { backdate, resetDatabase } from './reset.js';
import { demoTasks } from './seed-data.js';

const env = z
  .object({
    DEMO_API_URL: z.string().url().default('http://api:4310'),
    RUNNER_TOKEN: z.string().min(24),
    DEMO_RESET_HOUR: z.coerce.number().int().min(0).max(23).default(3),
    DEMO_MAX_ACTIVE: z.coerce.number().int().min(1).max(4).default(3),
    DEMO_SPEED: z.coerce.number().positive().max(50).default(1),
  })
  .parse(process.env);
if (!config.demo) throw new Error('The demo simulator runs only with CREWFLOOR_DEMO=true');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (line: string) => console.log(`[demo] ${line}`);
const terminal = ['completed', 'failed', 'cancelled', 'interrupted'];

async function waitForApi() {
  for (;;) {
    const ok = await fetch(`${env.DEMO_API_URL}/api/v1/health`)
      .then((r) => r.ok)
      .catch(() => false);
    if (ok) return;
    await sleep(2000);
  }
}

/** The next DEMO_RESET_HOUR:00 UTC. */
function nextReset(now = new Date()) {
  const at = new Date(now);
  at.setUTCHours(env.DEMO_RESET_HOUR, 0, 0, 0);
  if (at <= now) at.setUTCDate(at.getUTCDate() + 1);
  return at.getTime();
}

async function cycle(stopping: () => boolean) {
  await waitForApi();
  await resetDatabase();
  const client = new DemoClient(env.DEMO_API_URL);
  await client.setUp(config.appToken);
  const world = await seedWorld(client);
  const history: { task: Record<string, any>; done: boolean }[] = [];
  for (const task of demoTasks) {
    const row = await fileTask(client, world, task, task.start === 'blocked' ? 'blocked' : 'new');
    if (task.start === 'done' || task.start === 'review')
      history.push({ task: row, done: task.start === 'done' });
  }
  log(`Workspace seeded: ${world.agents.size} agents, ${demoTasks.length} tasks`);

  const runner = new FakeRunner({ api: env.DEMO_API_URL, token: env.RUNNER_TOKEN, speed: 25 });
  void runner.start();
  try {
    // History: the finished work, played fast, then moved back over the past days.
    const started = [];
    for (const { task } of history) started.push(await startRun(client, world, task));
    const deadline = Date.now() + 10 * 60_000;
    for (;;) {
      const { runs } = await client.call('GET', '/state');
      const ids = new Set(started.map((r) => r.id));
      const open = runs.filter((r: any) => ids.has(r.id) && !terminal.includes(r.status));
      if (!open.length || Date.now() > deadline) break;
      await sleep(2000);
    }
    for (const { task, done } of history)
      if (done) await client.call('PATCH', `/tasks/${task.id}`, { status: 'done' });
    const span = 9 * 86_400_000;
    await backdate(
      started.map((run, i) => ({
        runId: run.id,
        taskId: run.taskId,
        // Older tasks first: the first history task is the oldest work.
        ms: history[i].done ? span * (1 - i / history.length) : 3_600_000 * (history.length - i),
      })),
    );
    log(`History played: ${started.length} runs`);

    runner.speed = env.DEMO_SPEED;
    runner.approvalRate = 0.3;
    runner.failRate = 0.1;
    const driver = new DemoDriver(client, world, {
      maxActive: env.DEMO_MAX_ACTIVE,
      reviewMs: 4 * 60_000,
      approvalMs: 45_000,
    });
    const until = nextReset();
    log(`Live until ${new Date(until).toISOString()}`);
    while (!stopping() && Date.now() < until) {
      await driver.tick().catch((e: Error) => log(`Tick failed: ${e.message}`));
      await sleep(15_000);
    }
  } finally {
    runner.stop();
  }
}

let stopped = false;
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => {
    stopped = true;
    void closeDatabase().then(() => process.exit(0));
  });
while (!stopped) {
  try {
    await cycle(() => stopped);
  } catch (e) {
    // A failed cycle (API down, reset refused) is logged and tried again; nothing is half-kept.
    log(`Cycle failed: ${(e as Error).message}`);
    await sleep(30_000);
  }
}
