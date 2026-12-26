import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { signIn } from './sign-in';

const postgres = createRequire(path.resolve('apps/api/package.json'))('postgres');
const shot = (name: string) => ({ path: `${process.env.SHOT_DIR}/${name}.png` });

// #191: a run's suggestions wait on one card; what is kept shows in the agent's panel.
test('keeps a suggested note, changes it and shows what a run started with', async ({ page }) => {
  test.setTimeout(90000);
  const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  const suffix = Date.now().toString(36).slice(-6);
  const name = `Ada ${suffix}`;
  const [project, run, task] = [randomUUID(), randomUUID(), randomUUID()];
  const old = { id: randomUUID(), text: `Tests run with npm ${suffix}` };
  const texts = [`Run pnpm db:up before the tests ${suffix}`, `The API port is 4000 ${suffix}`];
  await signIn(page);
  try {
    const created = await page.request.post('/api/v1/agents', {
      data: { name, runtime: 'claude' },
    });
    const agent = (await created.json()).id;
    await sql`INSERT INTO projects(id,name,path) VALUES(${project},${'Shop ' + suffix},${'/e2e/n' + suffix})`;
    await sql`INSERT INTO tasks(id,title) VALUES(${task},${'Fix login ' + suffix})`;
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,agent_id,task_id,input)
      VALUES(${run},${project},'claude','Fix it','completed',${agent},${task},${sql.json({ notes: [old] })})`;
    await sql`INSERT INTO agent_notes(id,agent_id,project_id,text,state) VALUES(${old.id},${agent},${project},${old.text},'kept')`;
    await sql`INSERT INTO agent_notes(agent_id,project_id,text,state,run_id,replaces,created_at) VALUES
      (${agent},${project},${texts[0]!},'waiting',${run},${old.id},now()),
      (${agent},${project},${texts[1]!},'waiting',${run},NULL,now()+interval '1 second')`;

    await page.goto('/agents');
    await page.getByRole('button', { name: 'Open approvals' }).click();
    const card = page.locator('[data-approval-card]').filter({ hasText: `${name} suggests` });
    await expect(card).toContainText('2 notes');
    await expect(card).toContainText(`Fix login ${suffix}`);
    await expect(card).toContainText(`Instead of: ${old.text}`);
    if (process.env.SHOT_DIR) await page.screenshot(shot('note-card'));
    const first = card.getByRole('listitem').filter({ hasText: texts[0]! });
    await first.getByRole('button', { name: 'Keep' }).click();
    await expect(card).toContainText('suggests a note');
    await card.getByRole('button', { name: 'Edit' }).click();
    await card.getByLabel('Note').fill(`The API port is 4001 ${suffix}`);
    await card.getByRole('button', { name: 'Keep' }).click();
    await expect(card).toHaveCount(0);

    await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
    const notes = page.getByRole('group', { name: `Notes in Shop ${suffix}` });
    await expect(notes).toContainText('2 of 20 notes');
    await expect(notes.getByRole('listitem').first()).toContainText(texts[0]!);
    await expect(notes).not.toContainText(old.text);
    await notes.getByRole('button', { name: `Edit note: ${texts[0]}` }).click();
    await page.getByRole('dialog').getByLabel(/^Note/).fill(`Start the database first ${suffix}`);
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await expect(notes).toContainText(`Start the database first ${suffix}`);
    await notes.scrollIntoViewIfNeeded();
    if (process.env.SHOT_DIR) await page.screenshot(shot('note-panel'));
    await notes
      .getByRole('button', { name: `Delete note: The API port is 4001 ${suffix}` })
      .click();
    await expect(notes).toContainText('1 of 20 notes');

    await page.goto(`/runs/${run}`);
    await page.getByText('Started with 1 note').click();
    await expect(page.getByRole('listitem').filter({ hasText: old.text })).toBeVisible();
  } finally {
    await sql`DELETE FROM agent_notes WHERE project_id=${project}`;
    await sql.end();
  }
});

test('the Suggest notes switch is saved with the agent', async ({ page }) => {
  await signIn(page);
  const name = `Sil ${Date.now().toString(36).slice(-6)}`;
  const created = await page.request.post('/api/v1/agents', { data: { name, runtime: 'claude' } });
  const { id } = await created.json();
  await page.goto('/agents');
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await page
    .getByRole('region', { name: `Agent ${name}` })
    .getByRole('button', { name: 'Edit' })
    .click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel(/^Suggest notes/).uncheck();
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toBeHidden();
  const saved = await (await page.request.get(`/api/v1/agents/${id}`)).json();
  expect(saved.suggestNotes).toBe(false);
});
