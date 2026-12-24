import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { signIn } from './sign-in';

const runnerToken =
  process.env.RUNNER_TOKEN ||
  /^RUNNER_TOKEN=(.*)$/m.exec(fs.readFileSync('.env', 'utf8'))?.[1] ||
  '';
const runnerHeaders = { Authorization: `Bearer ${runnerToken}` };

test.beforeEach(async ({ page }) => {
  await page.goto('/office');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeVisible();
});

const sections: [string, string, RegExp | undefined, string][] = [
  ['Office', 'Office', undefined, '/office'],
  ['Chat', 'Chat', undefined, '/chat'],
  ['Tasks', 'Tasks', undefined, '/tasks'],
  ['Runs', 'Runs', undefined, '/runs'],
  ['Agents', 'Agents', undefined, '/agents'],
  ['Workflows', 'Workflows', undefined, '/workflows'],
  ['Calendar', 'Calendar', undefined, '/calendar'],
  ['Skills & Plugins', 'Skills & Plugins', undefined, '/skills'],
  ['Apps (MCP)', 'Apps (MCP)', undefined, '/mcp'],
  ['Budget', 'Budget', undefined, '/budget'],
  ['External sessions', 'External sessions', undefined, '/sessions'],
  ['Settings', 'Settings', undefined, '/settings/projects'],
];

test('visits every rail section and shows a heading, with coming-soon sections naming their milestone', async ({
  page,
}) => {
  // Twelve routes, each compiled on first visit in Next dev: more than the default 30 s on a cold stack.
  test.slow();
  for (const [railLabel, heading, milestone, href] of sections) {
    await page.getByRole('link', { name: railLabel, exact: true }).click();
    // Next dev compiles each route on first visit; allow for that cold-start latency.
    await expect(page).toHaveURL(new RegExp(`${href}$`), { timeout: 15000 });
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    if (milestone) await expect(page.getByText(milestone)).toBeVisible();
  }
});

test('Cmd+K jumps to a section', async ({ page }) => {
  await page.keyboard.press('Meta+k');
  await page.getByPlaceholder('What would you like to do?').fill('Skills');
  await page.getByText('Go to Skills & Plugins', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Skills & Plugins', exact: true })).toBeVisible();
});

test.describe('theme toggle', () => {
  test.use({ colorScheme: 'dark' });
  test('switches the stored and applied theme', async ({ page }) => {
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('button', { name: 'Toggle theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });
});

// Ported from manager.spec.ts: the system default and a stored theme preference.
for (const scheme of ['dark', 'light'] as const)
  test.describe(`system theme default (${scheme})`, () => {
    test.use({ colorScheme: scheme });
    test(`starts in ${scheme} theme when nothing is stored`, async ({ page }) => {
      await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
    });
  });

test.describe('stored theme preference', () => {
  test.use({ colorScheme: 'dark' });
  test('a stored preference overrides the system scheme', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('crewfloor-theme', 'light'));
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('the stored theme is applied before the first paint (#189)', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('crewfloor-theme', 'light');
      document.addEventListener('DOMContentLoaded', () => {
        (window as unknown as { themeAtLoad?: string }).themeAtLoad =
          document.documentElement.dataset.theme;
      });
    });
    await page.reload();
    expect(
      await page.evaluate(() => (window as unknown as { themeAtLoad?: string }).themeAtLoad),
    ).toBe('light');
  });

  test('a legacy am-theme preference is migrated (#189)', async ({ page }) => {
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('seeded')) {
        sessionStorage.setItem('seeded', '1');
        localStorage.removeItem('crewfloor-theme');
        localStorage.setItem('am-theme', 'light');
      }
    });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => localStorage.getItem('crewfloor-theme'))).toBe('light');
    expect(await page.evaluate(() => localStorage.getItem('am-theme'))).toBeNull();
  });
});

test('/ redirects to the Office', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/office$/);
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeVisible();
});

test.describe('responsive shell', () => {
  test('1280px keeps the side panel visible with no horizontal scroll', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(page.getByRole('tab', { name: 'Activity' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });

  test('1080px hides the panel behind a top-bar button and shrinks the rail to 56px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1080, height: 900 });
    await expect(page.getByRole('tab', { name: 'Activity' })).toBeHidden();
    const railBox = await page.getByRole('link', { name: 'Office' }).locator('..').boundingBox();
    expect(railBox?.width).toBeLessThanOrEqual(56);
    await page.getByRole('button', { name: 'Open side panel' }).click();
    await expect(page.getByRole('tab', { name: 'Activity' })).toBeVisible();
  });

  test('390px has no horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
});

test('activity panel shows a posted runner event within 1s', async ({ page }) => {
  const post = async (message: string) => {
    const response = await page.request.post('/api/v1/runner/events', {
      headers: runnerHeaders,
      data: [
        {
          id: randomUUID(),
          runId: null,
          sourceId: randomUUID(),
          sequence: 0,
          type: 'error',
          data: { message },
          at: new Date().toISOString(),
        },
      ],
    });
    expect(response.ok()).toBe(true);
  };
  // The 1s promise is about a connected stream, so first wait until it delivers.
  const warmUp = `Fixture warm-up ${Date.now()}`;
  await post(warmUp);
  await expect(page.getByText(warmUp)).toBeVisible();
  const marker = `Fixture activity ${Date.now()}`;
  await post(marker);
  await expect(page.getByText(marker)).toBeVisible({ timeout: 1000 });
});

test('stop all asks for confirmation, then cancels fixtures, holds schedules and turns into Resume', async ({
  page,
}) => {
  const projectResponse = await page.request.post('/api/v1/projects', {
    data: {
      name: 'Shell stop-all fixture',
      path: `${process.cwd()}/test-results/stop-all-${Date.now()}`,
    },
  });
  const project = await projectResponse.json();
  const launch = {
    projectId: project.id,
    provider: 'codex',
    prompt: 'Stop-all fixture; do not execute',
    model: '',
    baseRef: 'HEAD',
    skillIds: [],
  };
  const name = `Stop-all fixture schedule ${Date.now()}`;
  const scheduleResponse = await page.request.post('/api/v1/schedules', {
    data: {
      name,
      kind: 'once',
      timezone: 'Europe/Berlin',
      at: new Date(Date.now() + 86400000).toISOString(),
      enabled: true,
      launch,
    },
  });
  const schedule = await scheduleResponse.json();
  const runResponse = await page.request.post('/api/v1/runs', {
    headers: { 'Idempotency-Key': randomUUID() },
    data: launch,
  });
  const run = await runResponse.json();

  try {
    await page.reload();
    await page.getByRole('button', { name: 'Stop all' }).click();
    await expect(page.getByRole('heading', { name: 'Stop all?' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('heading', { name: 'Stop all?' })).toBeHidden();
    const afterCancel = await (await page.request.get(`/api/v1/runs/${run.id}`)).json();
    expect(afterCancel.run.status).not.toBe('cancelled');

    await page.getByRole('button', { name: 'Stop all' }).click();
    await page.getByRole('button', { name: 'Stop all', exact: true }).last().click();
    await expect(page.getByRole('status')).toContainText(/Stopped all/);
    await expect(page.getByText('Queue paused', { exact: true })).toBeVisible();

    const finishedRun = await (await page.request.get(`/api/v1/runs/${run.id}`)).json();
    expect(['cancelled', 'failed', 'completed', 'interrupted']).toContain(finishedRun.run.status);
    const state = await (await page.request.get('/api/v1/state')).json();
    expect(state.schedules.find((s: any) => s.id === schedule.id)?.enabled).toBe(true);

    await page.getByRole('link', { name: 'Calendar' }).click();
    await expect(page.getByText(/^Queue paused: schedules do not start runs/)).toBeVisible();
    await expect(
      page.locator('.schedule-row', { hasText: name }).getByText('Held: queue paused'),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByText('Queue paused', { exact: true })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Stop all' })).toBeVisible();
  } finally {
    await page.request.post('/api/v1/kill-switch', { data: { scope: 'all', action: 'resume' } });
    await page.request.delete(`/api/v1/schedules/${schedule.id}`);
  }
});

test('pause queue holds without cancelling and Resume clears the pill', async ({ page }) => {
  try {
    await page.getByRole('button', { name: 'Stop all' }).click();
    await page.getByRole('button', { name: 'Pause queue' }).click();
    await expect(page.getByText('Queue paused', { exact: true })).toBeVisible();
    const state = await (await page.request.get('/api/v1/state')).json();
    expect(state.settings.killSwitch.all).toBe(true);
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByRole('button', { name: 'Stop all' })).toBeVisible();
  } finally {
    await page.request.post('/api/v1/kill-switch', { data: { scope: 'all', action: 'resume' } });
  }
});

test('SSE reconnects with after=<cursor> on a transient failure and shows no duplicates', async ({
  page,
}) => {
  let failedOnce = false;
  await page.route('**/api/v1/events*', async (route, request) => {
    if (!failedOnce && !request.url().includes('after=')) {
      failedOnce = true;
      await route.fulfill({ status: 502, body: '' });
      return;
    }
    await route.continue();
  });
  // The session cookie survives the reload, so the shell re-authenticates without a login form.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Office', exact: true })).toBeVisible();

  const marker = `Reconnect fixture ${Date.now()}`;
  await page.request.post('/api/v1/runner/events', {
    headers: runnerHeaders,
    data: [
      {
        id: randomUUID(),
        runId: null,
        sourceId: randomUUID(),
        sequence: 0,
        type: 'error',
        data: { message: marker },
        at: new Date().toISOString(),
      },
    ],
  });
  await expect(page.getByText(marker)).toHaveCount(1, { timeout: 10000 });
});

test('the left rail expands with labels, remembers it, and ⌘\\ toggles it (#189)', async ({
  page,
}) => {
  await page.evaluate(() => localStorage.removeItem('crewfloor-shell'));
  await page.reload();
  const rail = page.getByRole('complementary', { name: 'Main navigation' });
  expect((await rail.boundingBox())!.width).toBeLessThanOrEqual(64);
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect(rail.getByText('Tasks', { exact: true })).toBeVisible();
  await expect(rail.getByText('Capabilities', { exact: true })).toBeVisible();
  expect((await rail.boundingBox())!.width).toBeGreaterThan(200);
  await page.reload();
  await expect(rail.getByText('Tasks', { exact: true })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+Backslash');
  await expect(rail.getByText('Tasks', { exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
});

test('the side panel can be hidden, stays hidden, and reopens for an approval (#189)', async ({
  page,
}) => {
  await page.evaluate(() => localStorage.removeItem('crewfloor-shell'));
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Activity' })).toBeVisible();
  await page.getByRole('button', { name: 'Hide side panel' }).click();
  await expect(page.getByRole('tab', { name: 'Activity' })).toBeHidden();
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Activity' })).toBeHidden();
  await page.getByRole('button', { name: 'Show side panel' }).click();
  await expect(page.getByRole('tab', { name: 'Activity' })).toBeVisible();
});

test('the app has a favicon, an Apple touch icon and the logo in the rail (#189)', async ({
  page,
  request,
}) => {
  const icon = page.locator('link[rel="icon"]').first();
  await expect(icon).toHaveAttribute('href', /icon/);
  const href = await icon.getAttribute('href');
  expect((await request.get(href!)).ok()).toBe(true);
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Crewfloor home' })).toBeVisible();
});

test('Chat starts with the side panel hidden and remembers its own choice (#189)', async ({
  page,
}) => {
  await page.evaluate(() => localStorage.removeItem('crewfloor-shell'));
  await page.goto('/chat');
  const panel = page.getByRole('complementary', { name: 'Side panel' });
  await expect(page.getByRole('heading', { name: 'What should we work on?' })).toBeVisible();
  await expect(panel).toBeHidden();
  await page.getByRole('button', { name: 'Show side panel' }).click();
  await expect(panel).toBeVisible();
  // Other pages keep their own setting.
  await page.getByRole('link', { name: 'Tasks', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible();
  await expect(panel).toBeVisible();
  await page.getByRole('button', { name: 'Hide side panel' }).click();
  await page.getByRole('link', { name: 'Chat', exact: true }).click();
  await expect(panel).toBeVisible();
});

test('Settings → Policies has no horizontal scroll at 1280px and 768px (#189)', async ({
  page,
}) => {
  for (const width of [1280, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/settings/policies');
    await expect(page.getByRole('heading', { name: 'Policies' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
});

test('the Project switcher filters by typing, picks with the keyboard and persists (#206)', async ({
  page,
}) => {
  const suffix = Date.now().toString(36);
  const make = async (name: string) =>
    (
      await page.request.post('/api/v1/projects', {
        data: { name, path: `${process.cwd()}/test-results/${name.replace(/\W/g, '-')}` },
      })
    ).json() as Promise<{ id: string }>;
  const alpha = await make(`Alpha ${suffix}`);
  await make(`Beta ${suffix}`);
  await page.reload();

  const switcher = page.getByRole('combobox', { name: 'Project', exact: true });
  await switcher.click();
  await page.keyboard.type(`alpha ${suffix}`);
  await expect(page.getByRole('option', { name: `Beta ${suffix}` })).toHaveCount(0);
  await expect(page.getByRole('option', { name: `Alpha ${suffix}` })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(switcher).toHaveText(`Alpha ${suffix}`);
  expect(await page.evaluate(() => localStorage.getItem('am-selected-project'))).toBe(alpha.id);

  await page.reload();
  await expect(switcher).toHaveText(`Alpha ${suffix}`);

  await switcher.click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('option')).toHaveCount(0);
  await expect(switcher).toBeFocused();

  await switcher.click();
  // The top bar must not clip the list: toBeVisible ignores clipping, toBeInViewport does not.
  await expect(page.getByRole('option', { name: `Alpha ${suffix}` })).toBeInViewport();
  await page.getByRole('option', { name: 'Add project', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Add a project' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('am-selected-project'))).toBe(alpha.id);
});
