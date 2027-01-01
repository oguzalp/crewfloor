import { test, expect, type Browser } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { runImageUploader } from '../../apps/runner/src/platform-client';
import { imageCollector } from '../../apps/runner/src/run-images';
import { signIn } from './sign-in';

const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');

/** A screenshot of a small page; `noise` makes it a PNG of more than 1 MB. */
async function shot(browser: Browser, title: string, noise = false) {
  const page = await browser.newPage({ viewport: { width: 900, height: 560 } });
  await page.setContent(`<body style="margin:0;font:20px sans-serif"><h1 style="padding:24px">${title}</h1>
    <canvas width="900" height="420"></canvas>`);
  if (noise)
    await page.evaluate(() => {
      const ctx = document.querySelector('canvas')!.getContext('2d')!;
      const data = ctx.createImageData(900, 420);
      data.data.forEach((_, i) => (data.data[i] = i % 4 === 3 ? 255 : Math.random() * 256));
      ctx.putImageData(data, 0, 0);
    });
  const png = await page.screenshot();
  await page.close();
  return png;
}

// #284: through the runner's own code and the real API, so what shows is what a run would store.
test('shows screenshots below their step and opens them with the keyboard', async ({
  page,
  browser,
  baseURL,
}) => {
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const [projectId, runId, token] = [randomUUID(), randomUUID(), `e2e-${randomUUID()}`];
  const platformTokenHash = createHash('sha256').update(token).digest('hex');
  const input = { projectId, platformTokenHash };
  const collect = imageCollector(
    runImageUploader({ api: baseURL!, runId, runToken: token }, fetch),
  );
  let sequence = 0;
  const tool = async (raw: Record<string, unknown>) => {
    const { data, images } = await collect(raw);
    await sql`INSERT INTO events(id,run_id,source_id,sequence,type,data)
      VALUES(${randomUUID()},${runId},${'images:' + runId},${sequence++},'tool',
        ${sql.json({ ...data, images })})`;
  };
  const take = async (filename: string, data: string) => {
    const id = randomUUID();
    const name = 'mcp__playwright__browser_take_screenshot';
    await tool({ id, name, phase: 'started', input: { filename } });
    const text = {
      type: 'text',
      text: `Saved ${filename}\n- Page URL: http://localhost:3000/signup`,
    };
    const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data } };
    await tool({ id, phase: 'completed', result: [text, image] });
  };
  await signIn(page);
  try {
    await sql`INSERT INTO projects(id,name,path) VALUES(${projectId},'Invoices',${'/e2e/' + runId})`;
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,input)
      VALUES(${runId},${projectId},'claude','Test the new sign-up form.','running',${sql.json(input)})`;
    const large = await shot(browser, 'Sign up', true);
    expect(large.length).toBeGreaterThan(1024 * 1024);
    await take('form.png', large.toString('base64'));
    await page.goto(`/runs/${runId}`);
    const chat = page.getByRole('region', { name: 'Conversation' });
    const first = chat.getByRole('button', { name: 'Open screenshot form.png' });
    const loaded = () =>
      first.locator('img').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth);
    await expect.poll(loaded).toBe(900);

    await take('done.png', (await shot(browser, 'Account created')).toString('base64'));
    await take('fake.png', Buffer.from('<svg onload="alert(1)"/>').toString('base64'));
    await expect(chat.getByRole('button', { name: 'Open screenshot done.png' })).toBeVisible();
    await expect(chat).toContainText('fake.png was not kept: it is not a PNG, JPEG, GIF or WebP.');
    await sql`UPDATE runs SET status='completed' WHERE id=${runId}`;
    await page.reload();
    await expect.poll(loaded).toBe(900);
    await chat.getByRole('button', { name: 'Used the browser 3 times' }).click();
    await chat
      .getByRole('button', { name: /take screenshot/ })
      .first()
      .click();
    await expect(chat).toContainText('Saved form.png');

    await first.focus();
    await page.keyboard.press('Enter');
    const view = page.getByRole('dialog', { name: 'form.png' });
    await expect(view).toContainText('http://localhost:3000/signup');
    await expect(view).toContainText('1 of 2');
    await page.keyboard.press('ArrowRight');
    const second = page.getByRole('dialog', { name: 'done.png' });
    await expect(second).toContainText('2 of 2');
    await page.keyboard.press('ArrowRight');
    await expect(second).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(view).toBeVisible();
    const download = page.waitForEvent('download');
    await view.getByRole('link', { name: 'Download' }).click();
    expect((await download).suggestedFilename()).toBe('form.png');
    await page.keyboard.press('Escape');
    await expect(view).toBeHidden();
    await expect(first).toBeFocused();

    const result = page.getByRole('region', { name: 'Result' });
    await expect(result).toContainText('Screenshots2 View all');
    await result.getByRole('button', { name: 'View all' }).click();
    await expect(view).toBeVisible();
  } finally {
    await sql`DELETE FROM events WHERE run_id=${runId}`;
    await sql`DELETE FROM runs WHERE id=${runId}`;
    await sql`DELETE FROM projects WHERE id=${projectId}`;
    await sql.end();
  }
});
