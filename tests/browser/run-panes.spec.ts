import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { signIn } from './sign-in';

const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');
const file = (name: string, lines: number) =>
  [
    `diff --git a/${name} b/${name}`,
    'new file mode 100644',
    '--- /dev/null',
    `+++ b/${name}`,
    `@@ -0,0 +1,${lines} @@`,
    ...Array.from({ length: lines }, (_, i) => `+${name} line ${i + 1}`),
  ].join('\n');

// #223: the list, the conversation and the side panel next to each other, or one at a time.
test('run page keeps changes and approvals in reach at every width', async ({ page }) => {
  test.setTimeout(120000);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const suffix = Date.now().toString(36);
  const [project, run, other, live] = Array.from({ length: 4 }, () => randomUUID());
  const insert = (id: string, prompt: string, status: string) =>
    sql`INSERT INTO runs(id,project_id,provider,prompt,status,input,session_id,worktree)
      VALUES(${id},${project},'claude',${`${prompt} ${suffix}`},${status},'{}',${'s' + id},'/wt/panes')`;
  const add = (sequence: number, type: string, data: object) =>
    sql`INSERT INTO events(id,run_id,source_id,sequence,type,data)
      VALUES(${randomUUID()},${run},${'p' + run},${sequence},${type},${sql.json(data)})`;
  try {
    await sql`INSERT INTO projects(id,name,path) VALUES(${project},${'Panes ' + suffix},${'/e2e/p' + suffix})`;
    await insert(run, 'Add the tax column', 'completed');
    await insert(other, 'Another finished one', 'failed');
    await insert(live, 'Still going', 'running');
    await add(1, 'message', { text: 'Long answer.\n\n'.repeat(80) });
    const input = { file_path: '/wt/panes/src/last.ts', old_string: 'a', new_string: 'b' };
    await add(2, 'tool', { phase: 'started', id: 'e', name: 'Edit', input });
    await add(3, 'tool', { phase: 'completed', id: 'e', result: 'ok' });
    await add(4, 'artifact', {
      kind: 'diff',
      text: `${file('src/first.ts', 200)}\n${file('src/last.ts', 5)}\n`,
    });

    await signIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/runs/${run}`);
    const list = page.getByRole('region', { name: 'Run list' });
    const chat = page.getByRole('region', { name: 'Conversation' });
    const panel = page.getByRole('complementary', { name: 'Side panel' });
    await expect(
      list.getByRole('link', { name: new RegExp(`tax column ${suffix}`) }),
    ).toHaveAttribute('aria-current', 'page');
    // The changes are there without scrolling; an edit goes to its file.
    await expect(panel.getByRole('tab', { name: 'Changes (2)' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const last = panel.getByRole('region', { name: 'src/last.ts' });
    await expect(last).not.toContainText('src/last.ts line 5');
    await panel.getByRole('tab', { name: 'Details' }).click();
    await expect(panel).toContainText('/wt/panes');
    await chat.getByRole('button', { name: /Edited src\/last\.ts/ }).click();
    await expect(last).toContainText('src/last.ts line 5');
    await expect(last).toBeInViewport();
    await panel.getByRole('tab', { name: 'Approvals' }).click();
    await expect(chat).toBeVisible();
    await page.getByRole('button', { name: 'Hide side panel' }).click();
    await expect(panel).toBeHidden();
    await page.getByRole('button', { name: 'Open approvals' }).click();
    await expect(panel).toBeVisible();

    for (const width of [1440, 1024, 390]) {
      await page.setViewportSize({ width, height: 844 });
      for (const view of ['Conversation', 'Changes (2)']) {
        const button = page
          .getByRole('group', { name: 'View' })
          .getByRole('button', { name: view });
        if (width === 390) await button.click();
        const over = await page.evaluate(() =>
          [
            document.documentElement,
            ...document.querySelectorAll('main, .run-main, .run-chat, .run-pane-scroll'),
          ]
            .filter((e) => e.scrollWidth > e.clientWidth + 1)
            .map((e) => `${e.tagName}.${e.className}`),
        );
        expect(over, `${view} at ${width}px`).toEqual([]);
      }
    }
    // One pane at a time on a phone.
    await expect(panel).toBeVisible();
    await expect(chat).toBeHidden();
    await page
      .getByRole('group', { name: 'View' })
      .getByRole('button', { name: 'Conversation' })
      .click();
    await expect(chat).toBeVisible();
    await expect(panel).toBeHidden();

    // The folded list opens over the run and closes with the choice.
    await expect(list).toBeHidden();
    await page.getByRole('button', { name: 'Show runs' }).click();
    await list.getByRole('link', { name: new RegExp(`Another finished one ${suffix}`) }).click();
    await expect(page).toHaveURL(new RegExp(other));
    await expect(list).toBeHidden();

    // Several at once: only finished runs can be picked.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/runs');
    await list.getByLabel('Search runs…').fill(suffix);
    await list.getByRole('button', { name: 'Select', exact: true }).click();
    await expect(list.getByRole('checkbox', { name: /Still going/ })).toBeDisabled();
    await list.getByRole('button', { name: 'Select all finished (2)' }).click();
    await list.getByRole('button', { name: 'Archive 2 runs' }).click();
    await expect(page.getByRole('status')).toContainText('Archived 2 runs');
    await expect(list.getByRole('link', { name: /Still going/ })).toBeVisible();
    await expect(list.getByRole('link', { name: /tax column/ })).toHaveCount(0);
    await list.getByRole('button', { name: 'Archived' }).click();
    await expect(list.getByRole('link', { name: new RegExp(suffix) })).toHaveCount(2);
  } finally {
    await sql`DELETE FROM events WHERE run_id=${run}`;
    await sql`DELETE FROM runs WHERE project_id=${project}`;
    await sql`DELETE FROM projects WHERE id=${project}`;
    await sql.end();
  }
});

test('the run list drags wider, remembers its width and resets on double-click', async ({
  page,
}) => {
  await signIn(page);
  await page.setViewportSize({ width: 1300, height: 900 });
  await page.goto('/runs');
  const list = page.getByRole('region', { name: 'Run list' });
  const width = () => list.evaluate((el) => Math.round(el.getBoundingClientRect().width));
  const handle = list.getByRole('separator', { name: 'Resize run list' });
  await expect(list).toBeVisible();
  expect(await width()).toBe(288);

  const drag = async (by: number) => {
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + 3, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 3 + by, box.y + 300, { steps: 5 });
    await page.mouse.up();
  };
  await drag(100);
  expect(Math.abs((await width()) - 388)).toBeLessThanOrEqual(4);
  const dragged = await width();
  await page.reload();
  await expect.poll(width).toBe(dragged);

  await handle.focus();
  await page.keyboard.press('ArrowRight');
  expect(await width()).toBe(dragged + 32);
  await drag(600);
  expect(await width()).toBe(480);
  await drag(-600);
  expect(await width()).toBe(264);
  // The narrowest list still holds its buttons.
  expect(await list.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await handle.dblclick();
  expect(await width()).toBe(288);

  // On a phone the list is the page, whatever width was saved.
  await drag(100);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(handle).toBeHidden();
  // Polled: the rail takes a moment to narrow.
  await expect
    .poll(() => list.evaluate((el) => el.parentElement!.clientWidth - el.offsetWidth))
    .toBe(0);
});
