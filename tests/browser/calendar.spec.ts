import { test, expect } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

// Cells are laid out in browser local time; the acceptance criterion is Europe/Berlin.
test.use({ timezoneId: 'Europe/Berlin' });

test('create a routine for an agent and see it projected on the calendar', async ({ page }) => {
  await page.goto('/calendar');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Calendar', exact: true })).toBeVisible();

  const suffix = Date.now().toString(36);
  const project = await (
    await page.request.post('/api/v1/projects', {
      data: {
        name: `Calendar ${suffix}`,
        path: `${process.cwd()}/test-results/calendar-${suffix}`,
      },
    })
  ).json();
  const agent = await (
    await page.request.post('/api/v1/agents', { data: { name: `Cal ${suffix}`, runtime: 'codex' } })
  ).json();
  await page.reload();

  await page.getByRole('button', { name: 'New schedule' }).click();
  const dialog = page.getByRole('dialog');
  const name = `Routine ${suffix}`;
  await dialog.getByLabel('Schedule name').fill(name);
  await choose(dialog.getByLabel('Type'), 'routine');
  await dialog.getByRole('textbox', { name: 'Timezone', exact: true }).fill('Europe/Berlin');
  await dialog.getByLabel('Cron expression').fill('0 9 * * *');
  await dialog.getByLabel('Task title').fill('Daily triage');
  await dialog.getByLabel('Ask me before each run').check();
  await choose(dialog.getByRole('combobox', { name: 'Agent' }), agent.id);
  await choose(dialog.getByRole('combobox', { name: 'Project', exact: true }), project.id);
  await dialog.getByLabel('What should the agent do?').fill('Calendar fixture; do not execute');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toBeHidden();

  const row = page.locator('.schedule-row', { hasText: name });
  await expect(row).toContainText('Routine, asks first');

  // Next week is always inside the 30-day projection: one dashed card per day at 09:00.
  await page.getByRole('button', { name: 'Next week' }).click();
  // A busy hour shows two items and "+N more" (#189); open them all.
  for (const more of await page.locator('[data-hour="9"] button[aria-expanded="false"]').all())
    await more.click();
  const cards = page.locator('[data-kind="routine"]', { hasText: name });
  await expect(cards).toHaveCount(7);
  await expect(
    page.locator('[data-hour="9"] [data-kind="routine"]', { hasText: name }),
  ).toHaveCount(7);
  // 24-hour times, matching the hour column, whatever the locale.
  await expect(cards.first()).toContainText('09:00');

  await page.getByRole('button', { name: 'Month' }).click();
  await expect(cards.first()).toBeVisible();

  // The anchor is still a week ahead, inside the projection: one routine that day.
  await page.getByRole('button', { name: 'Day', exact: true }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('09:00');
  const dayHeading = page.locator('section[aria-label="Calendar"] [data-day] h3');
  const shownDay = await dayHeading.textContent();
  await page.getByRole('button', { name: 'Next day' }).click();
  await expect(dayHeading).not.toHaveText(shownDay!);
  await expect(cards).toHaveCount(1);

  await page.setViewportSize({ width: 768, height: 900 });
  await page.getByRole('button', { name: 'Agenda' }).click();
  const agenda = page.getByRole('list', { name: 'Agenda' });
  // 14 days from 8 days ahead; the 30-day projection covers all of them.
  await expect(agenda.locator('[data-kind="routine"]', { hasText: name })).toHaveCount(14);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  const range = page.locator('section[aria-label="Calendar"] h3').first();
  const shownRange = await range.textContent();
  await page.getByRole('button', { name: 'Previous agenda' }).click();
  await expect(range).not.toHaveText(shownRange!);

  await row.getByRole('button', { name: `Delete ${name}` }).click();
  await expect(row).toBeHidden();
});
