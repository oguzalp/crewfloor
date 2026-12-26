import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { signIn } from './sign-in';

// #190: a team leaves as one file and comes back through a preview that shows all of it.
test('exports a team and imports it with a preview', async ({ page }) => {
  test.setTimeout(90000);
  const tag = Date.now().toString(36).slice(-5);
  await signIn(page);
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api/v1${path}`, { data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const skill = `---\nname: tidy-${tag}\ndescription: Tidies\n---\nKeep it tidy`;
  const { id: skillId } = await post('/skills', { content: skill });
  await post('/agents', {
    name: `Tia ${tag}`,
    runtime: 'claude',
    instructions: 'Work in /Users/ada/site\n**Write** small changes',
    skillIds: [skillId],
    commandRules: { allow: ['npm test:*'], deny: [] },
  });

  await page.goto('/agents');
  await page.getByRole('button', { name: 'Export team' }).click();
  const out = page.getByRole('dialog', { name: 'Export a team' });
  await out.getByLabel('Team name').fill(`Team ${tag}`);
  await out.getByLabel(`Tia ${tag}`).check();
  await out.getByRole('button', { name: 'Preview' }).click();
  await expect(out.getByText(`agents › Tia ${tag} › instructions, line 1`)).toBeVisible();
  const save = out.getByRole('button', { name: 'Download file' });
  await expect(save).toBeDisabled();
  await out.getByLabel(/I checked these places/).check();
  if (process.env.SHOT_DIR)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/team-export.png` });
  const waiting = page.waitForEvent('download');
  await save.click();
  const file = await waiting;
  expect(file.suggestedFilename()).toBe(`team-${tag}.crewfloor-team.json`);
  await expect(out).toHaveCount(0);
  const content = await fs.readFile(await file.path(), 'utf8');

  await page.getByRole('button', { name: 'Import team' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import a team' });
  const pick = (text: string) =>
    dialog.getByLabel('Team file').setInputFiles({
      name: 'team.json',
      mimeType: 'application/json',
      buffer: Buffer.from(text),
    });
  await pick('{ broken');
  await expect(dialog.getByRole('alert')).toContainText('This file is damaged');
  await expect(dialog.getByRole('button', { name: 'Import team' })).toBeDisabled();

  await pick(content);
  const agent = dialog.locator(`[data-team-item="Tia ${tag}"]`);
  await expect(agent).toContainText(`Renamed to Tia ${tag} 2`);
  await expect(agent.getByLabel(`Instructions of Tia ${tag}`)).toContainText('**Write** small');
  await expect(agent).toContainText('In the file, not applied: npm test:*');
  await expect(dialog.locator(`[data-team-item="tidy-${tag}"]`)).toContainText('Uses yours');
  if (process.env.SHOT_DIR)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/team-import.png` });
  await agent.getByLabel(/Use the permissions and commands from the file/).check();
  await expect(agent).toContainText('Always allowed commands: npm test:*');
  await dialog.getByRole('button', { name: 'Import team' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(`Tia ${tag} 2`).first()).toBeVisible();
});
