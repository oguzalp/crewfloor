/**
 * `pnpm --filter @crewfloor/api demo`: the public demo's simulator (docs/DEPLOYMENT.md, "Public
 * demo"). Each cycle resets the demo database, builds the fictional workspace through the API,
 * plays a few days of history fast, then keeps the floor moving until the next daily reset.
 * It needs CREWFLOOR_DEMO=true and a database whose name contains "demo".
 */
import { z } from 'zod';
import { config } from '../config.js';
import { closeDatabase } from '../db.js';
import {
  DemoClient,
  DemoDriver,
  fileTask,
  playChats,
  seedWorld,
  startTask,
  until,
  type DemoWorld,
} from './driver.js';
import { FakeRunner } from './runner.js';
import { backdate, resetDatabase } from './reset.js';
import { demoTasks, type DemoTask } from './seed-data.js';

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

/** History runs play this much faster; their times are spread again afterwards (backdate). */
const HISTORY_SPEED = 40;
const HISTORY_STRETCH = 12;
/** Between two starts at speed 1: about 360 a day, which the seeded budgets hold. */
const START_MS = 240_000;
/** Live runs play at half speed, about five minutes each, so that one or two are always working. */
const LIVE_PACE = 0.5;

/** The finished work of the past days and the chats, played fast, then moved back in time. */
async function playHistory(
  client: DemoClient,
  world: DemoWorld,
  driver: DemoDriver,
  history: { id: string; start: DemoTask['start'] }[],
) {
  const chats = playChats(client, world);
  for (const { id } of history) await startTask(client, world, id);
  const ids = new Set(history.map((h) => h.id));
  await until(async () => {
    const { runs, tasks, approvals } = await client.call('GET', '/state');
    await driver.answerApprovals(approvals, Date.now(), 0);
    // A workflow's task is in review between two steps and done at the end.
    const working = tasks.some(
      (t: any) => ids.has(t.id) && world.items.get(t.id)!.workflow && t.status !== 'done',
    );
    return !working && !runs.some((r: any) => ids.has(r.taskId) && !terminal.includes(r.status));
  });
  for (const { id, start } of history)
    if (start === 'done' && !world.items.get(id)!.workflow) await driver.accept(id);
  const span = 9 * 86_400_000;
  await backdate(
    [
      ...history.map(({ id, start }, i) => ({
        taskId: id,
        // Older tasks first: the first history task is the oldest work.
        ms: start === 'done' ? span * (1 - i / history.length) : 3_600_000 * (history.length - i),
      })),
      ...(await chats).map((id, i) => ({ conversationId: id, ms: 5_400_000 * (i + 1) })),
    ],
    HISTORY_STRETCH,
  );
}

async function cycle(stopping: () => boolean) {
  await waitForApi();
  await resetDatabase();
  const client = new DemoClient(env.DEMO_API_URL);
  await client.setUp(config.appToken);
  const world = await seedWorld(client);
  const history: { id: string; start: DemoTask['start'] }[] = [];
  for (const task of demoTasks) {
    const row = await fileTask(client, world, task, task.start === 'blocked' ? 'blocked' : 'new');
    if (task.start === 'done' || task.start === 'review' || task.planFirst)
      history.push({ id: row.id, start: task.start });
  }
  log(`Workspace seeded: ${world.agents.size} agents, ${demoTasks.length} tasks`);

  const runner = new FakeRunner({
    api: env.DEMO_API_URL,
    token: env.RUNNER_TOKEN,
    speed: HISTORY_SPEED,
  });
  void runner.start();
  const driver = new DemoDriver(client, world, {
    maxActive: env.DEMO_MAX_ACTIVE,
    reviewMs: (10 * 60_000) / env.DEMO_SPEED,
    approvalMs: 90_000 / env.DEMO_SPEED,
    startMs: START_MS / env.DEMO_SPEED,
  });
  try {
    await playHistory(client, world, driver, history);
    log(`History played: ${history.length} tasks`);

    runner.speed = env.DEMO_SPEED * LIVE_PACE;
    runner.approvalRate = 0.3;
    runner.failRate = 0.1;
    const end = nextReset();
    log(`Live until ${new Date(end).toISOString()}`);
    while (!stopping() && Date.now() < end) {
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
