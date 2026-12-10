import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { signIn as signInSession } from './sign-in';

const env = (name: string) =>
  process.env[name] ||
  new RegExp(`^${name}=(.*)$`, 'm').exec(fs.readFileSync('.env', 'utf8'))?.[1] ||
  '';
const runnerHeaders = { Authorization: `Bearer ${env('RUNNER_TOKEN')}` };

async function signIn(page: Page) {
  await page.goto('/office');
  await signInSession(page);
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeAttached();
}

async function runnerEvents(page: Page, runId: string, events: [string, object][]) {
  const sourceId = randomUUID();
  const response = await page.request.post('/api/v1/runner/events', {
    headers: runnerHeaders,
    data: events.map(([type, data], sequence) => ({
      id: randomUUID(),
      runId,
      sourceId,
      sequence,
      type,
      data,
      at: new Date().toISOString(),
    })),
  });
  expect(response.ok(), await response.text()).toBe(true);
}

const created: string[] = [];
// Archives this test's agents even when it fails, so they do not take the next run's desks.
test.afterEach(async ({ page }) => {
  for (const id of created.splice(0)) await page.request.delete(`/api/v1/agents/${id}`);
});

/** A fixture agent in the emptiest zone, so it gets a desk. */
async function fixtureAgent(page: Page, name: string) {
  const state = await (await page.request.get('/api/v1/state')).json();
  // Zones seat a few desks each, other specs leave agents behind, and only the first six
  // departments get a zone (layout.ts): use the emptiest of those six.
  const count = (id: string) =>
    state.agents.filter(
      (a: { departmentId: string; archivedAt: string | null }) =>
        a.departmentId === id && !a.archivedAt,
    ).length;
  const zone = [...state.departments]
    .sort((a: { sort: number }, b: { sort: number }) => a.sort - b.sort)
    .slice(0, 6)
    .sort((a: { id: string }, b: { id: string }) => count(a.id) - count(b.id))[0];
  const agent = (await (
    await page.request.post('/api/v1/agents', {
      data: { name, runtime: 'codex', departmentId: zone?.id ?? null },
    })
  ).json()) as { id: string };
  created.push(agent.id);
  return agent;
}

/** A fixture agent and a fixture run for it that no runner executes. */
async function fixtureAgentRun(page: Page) {
  const name = 'Desk ' + Date.now().toString(36).slice(-6);
  const agent = await fixtureAgent(page, name);
  const project = await (
    await page.request.post('/api/v1/projects', {
      data: { name: 'Office fixture', path: `${process.cwd()}/test-results/office-${Date.now()}` },
    })
  ).json();
  const run = await (
    await page.request.post('/api/v1/runs', {
      headers: { 'Idempotency-Key': randomUUID() },
      data: {
        projectId: project.id,
        provider: 'codex',
        agentId: agent.id,
        prompt: 'Office fixture; do not execute',
        model: '',
        baseRef: 'HEAD',
        skillIds: [],
      },
    })
  ).json();
  return { name, runId: run.id as string };
}

test('a fixture agent gets a desk, turns working, and its approval bubble opens Approvals', async ({
  page,
}) => {
  await signIn(page);
  const { name, runId } = await fixtureAgentRun(page);
  const label = page.getByRole('button', { name: new RegExp(`^${name}: `) });
  await expect(label).toBeVisible();

  await runnerEvents(page, runId, [['status', { status: 'running' }]]);
  await expect(label).toHaveAccessibleName(`${name}: Working · Office fixture; do not execute`);

  await runnerEvents(page, runId, [['approval', { toolName: 'Bash', approvalId: randomUUID() }]]);
  await expect(label).toHaveAccessibleName(`${name}: Awaiting approval · Bash`);
  await page.getByRole('button', { name: 'Approval needed' }).first().click();
  await expect(page.getByRole('tab', { name: /^Approvals/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  await label.click();
  await expect(page.getByRole('region', { name: `Agent ${name}` })).toBeVisible();
});

test('without WebGL the office falls back to List and explains why', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem('am-office-view');
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args) {
      return String(args[0]).startsWith('webgl') ? null : original.apply(this, args);
    } as typeof original;
  });
  await signIn(page);
  await expect(page.getByText('The 3D office could not start')).toBeVisible();
  await expect(page.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
});

test('List view: keyboard reaches an agent and its approval, and axe finds no serious issues', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.removeItem('am-office-view'));
  await signIn(page);
  // Reduced motion defaults to List.
  await expect(page.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
  const { name, runId } = await fixtureAgentRun(page);
  await runnerEvents(page, runId, [['approval', { toolName: 'Bash', approvalId: randomUUID() }]]);
  const row = page.getByRole('listitem').filter({ hasText: name });
  await expect(row.getByText('Awaiting approval · Bash')).toBeVisible();

  await row.getByRole('button', { name: 'Approval needed' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: /^Approvals/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await row.getByRole('button', { name: new RegExp(`^${name}`) }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: `Agent ${name}` })).toBeVisible();

  const results = await new AxeBuilder({ page }).include('main').analyze();
  const blocking = results.violations.filter((v) => ['serious', 'critical'].includes(v.impact!));
  expect(blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual([]);
});

/**
 * Replaces the live event stream: empty until `send` is called, then one fixture hand-off
 * between two new agents. Each reconnect repeats it; the client drops the repeated cursor.
 */
async function handoffStream(page: Page) {
  let body = 'retry: 300\n\n';
  await page.route(/\/api\/v1\/events(\?|$)/, (route) =>
    route.fulfill({ status: 200, contentType: 'text/event-stream', body }),
  );
  return {
    async send() {
      const tag = Date.now().toString(36).slice(-6);
      const from = (await fixtureAgent(page, `Sender ${tag}`)).id;
      const to = (await fixtureAgent(page, `Target ${tag}`)).id;
      // The stream is replaced, so only the 5 s state poll brings the new agents in.
      await expect(page.getByRole('button', { name: new RegExp(`^Target ${tag}: `) })).toBeVisible({
        timeout: 15000,
      });
      const event = {
        id: randomUUID(),
        runId: null,
        type: 'handoff',
        data: {
          fromAgentId: from,
          toAgentId: to,
          fromAgentName: 'Sender',
          toAgentName: 'Target',
          toStep: 'Review',
        },
        at: new Date().toISOString(),
        cursor: Number.MAX_SAFE_INTEGER,
      };
      body = `retry: 300\nid: ${event.cursor}\ndata: ${JSON.stringify(event)}\n\n`;
    },
  };
}

test('a hand-off event starts the hand-off effect in the 3D office', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('am-office-view'));
  const stream = await handoffStream(page);
  await signIn(page);
  await stream.send();
  await expect(page.getByLabel('3D office')).toHaveAttribute('data-handoffs', '1');
});

test('with reduced motion a hand-off shows no effect, only the end state', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const stream = await handoffStream(page);
  await signIn(page);
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await stream.send();
  // Give the stream a few reconnects to deliver the event.
  await page.waitForTimeout(1500);
  await expect(page.getByLabel('3D office')).not.toHaveAttribute('data-handoffs', /.*/);
});

test('a new agent, a failed run, a completed run and a merge each start their effect', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.removeItem('am-office-view'));
  await signIn(page);
  const office = page.getByLabel('3D office');
  const first = await fixtureAgentRun(page);
  // Its label means the scene is up and has its first model.
  await expect(page.getByRole('button', { name: new RegExp(`^${first.name}: `) })).toBeVisible();

  const second = await fixtureAgentRun(page);
  await expect(office).toHaveAttribute('data-arrivals', /^[1-9]/);

  await runnerEvents(page, first.runId, [['status', { status: 'failed', error: 'fixture' }]]);
  await expect(office).toHaveAttribute('data-failures', /^[1-9]/);

  await runnerEvents(page, second.runId, [
    ['status', { status: 'running' }],
    ['artifact', { kind: 'merge', pr: 'https://github.com/o/r/pull/1', sha: 'abc' }],
    ['status', { status: 'completed' }],
  ]);
  await expect(office).toHaveAttribute('data-merges', /^[1-9]/);
  await expect(office).toHaveAttribute('data-completions', /^[1-9]/);
});

test('with reduced motion a failed run starts no effect', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page);
  await page.getByRole('button', { name: '3D', exact: true }).click();
  const { name, runId } = await fixtureAgentRun(page);
  const label = page.getByRole('button', { name: new RegExp(`^${name}: `) });
  await expect(label).toBeVisible();
  await runnerEvents(page, runId, [['status', { status: 'failed', error: 'fixture' }]]);
  await expect(label).toHaveAccessibleName(`${name}: Error · run failed`);
  await expect(page.getByLabel('3D office')).not.toHaveAttribute('data-failures', /.*/);
  await expect(page.getByLabel('3D office')).not.toHaveAttribute('data-arrivals', /.*/);
});

/** Three fixture agents and two hand-offs of one workflow instance, sent on a replaced stream. */
async function teamStream(page: Page) {
  let body = 'retry: 300\n\n';
  await page.route(/\/api\/v1\/events(\?|$)/, (route) =>
    route.fulfill({ status: 200, contentType: 'text/event-stream', body }),
  );
  return async () => {
    const tag = Date.now().toString(36).slice(-6);
    const ids: string[] = [];
    for (const n of [1, 2, 3]) ids.push((await fixtureAgent(page, `Team ${n} ${tag}`)).id);
    // The stream is replaced, so only the 5 s state poll brings the new agents in.
    await expect(page.getByRole('button', { name: new RegExp(`^Team 3 ${tag}: `) })).toBeVisible({
      timeout: 15000,
    });
    const instanceId = randomUUID();
    const cursor = Number.MAX_SAFE_INTEGER - 10;
    body =
      'retry: 300\n' +
      [ids.slice(0, 2), ids.slice(1, 3)]
        .map(([from, to], i) => {
          const event = {
            id: randomUUID(),
            runId: null,
            type: 'handoff',
            data: { instanceId, fromAgentId: from, toAgentId: to, toStep: 'Review' },
            at: new Date().toISOString(),
            cursor: cursor + i,
          };
          return `id: ${event.cursor}\ndata: ${JSON.stringify(event)}\n\n`;
        })
        .join('');
  };
}

test('three agents of one workflow instance gather at the Meeting table', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('am-office-view'));
  const send = await teamStream(page);
  await signIn(page);
  await send();
  await expect(page.getByLabel('3D office')).toHaveAttribute('data-table-moves', '3');
});

test('with reduced motion the team sits down without a fade', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const send = await teamStream(page);
  await signIn(page);
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await send();
  await page.waitForTimeout(1500);
  await expect(page.getByLabel('3D office')).not.toHaveAttribute('data-table-moves', /.*/);
});

test('the lights follow the Berlin clock and Day / Night override it', async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem('am-office-view'));
  await signIn(page);
  const lights = page.getByRole('group', { name: 'Office lights' });
  // Not cleared in the init script: that would also clear it on the reload below.
  await lights.getByRole('button', { name: 'Auto' }).click();
  await expect(lights.getByRole('button', { name: 'Auto' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const office = page.getByLabel('3D office');
  await expect(office).toHaveAttribute('data-lights', /^(day|night)$/);

  await lights.getByRole('button', { name: 'Night' }).click();
  await expect(office).toHaveAttribute('data-lights', 'night');
  await lights.getByRole('button', { name: 'Day' }).click();
  await expect(office).toHaveAttribute('data-lights', 'day');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
  await expect(office).toHaveAttribute('data-lights', 'day');
});
