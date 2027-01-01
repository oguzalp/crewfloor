import { test, expect } from '@playwright/test';
import { signIn } from './sign-in';

/**
 * #17: the example extension's screens. Core has no extension, so this runs only against a stack
 * whose registries hold it: EXAMPLE_EXTENSION=1 (docs/EXTENSIONS.md, "Try the example").
 */
test.skip(!process.env.EXAMPLE_EXTENSION, 'needs the example extension in the build');

test('an extension has a Settings page, a team and a project section', async ({ page }) => {
  test.setTimeout(120000);
  await signIn(page);
  const name = `Ext ${Date.now().toString(36)}`;
  const made = await page.request.post('/api/v1/projects', {
    data: { name, path: `/tmp/${name}` },
  });
  expect(made.ok(), await made.text()).toBe(true);

  await page.goto('/settings/ext-nope');
  await expect(page.getByText('Page not found')).toBeVisible({ timeout: 60000 });
  await page.goto('/settings');
  await page.getByRole('link', { name: 'Example notes' }).click();
  await expect(page.getByRole('heading', { name: 'Hosts' })).toBeVisible({ timeout: 60000 });
  // A class only the extension uses: missing when Tailwind does not read its folder.
  await expect(page.locator('.gap-\\[13px\\]')).toHaveCSS('gap', '13px');
  await page.getByRole('button', { name: 'Look again' }).click();
  await expect(page.getByText('The runner looks again')).toBeVisible();

  await page.getByRole('button', { name: 'Import team' }).click();
  const importing = page.getByRole('dialog', { name: 'Import a team' });
  await expect(importing.getByLabel('Instructions of Note keeper')).toBeVisible();
  await expect(importing.getByLabel('Team file')).toHaveCount(0);
  await importing.getByRole('button', { name: 'Import team' }).click();
  await expect(importing).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Update skills/ })).toHaveCount(0);

  // As after a new version of the extension: the library holds another text.
  const team = async () => (await page.request.get('/api/v1/extensions/example-notes/team')).json();
  const [skill] = (await team()).skills;
  const edited = await page.request.put(`/api/v1/skills/${skill.id}`, {
    data: { content: `${skill.content} Edited.`, revision: skill.revision },
  });
  expect(edited.ok(), await edited.text()).toBe(true);
  await page.reload();
  await page.getByRole('button', { name: 'Update skills (1)' }).click();
  const updating = page.getByRole('dialog', { name: 'Update skills' });
  await updating.getByLabel(`Replace the text of ${skill.slug}`).check();
  await updating.getByRole('button', { name: 'Update skills' }).click();
  await expect(updating).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Update skills/ })).toHaveCount(0);
  expect((await team()).skills[0]).toMatchObject({ state: 'same', revision: skill.revision + 2 });

  await page.goto('/settings/projects');
  await page.getByRole('button', { name: `Settings for ${name}` }).click();
  const section = page.getByRole('region', { name: 'Example notes' });
  const use = page.getByRole('button', { name: 'Use Example notes in this project' });
  // A project that does not use the extension sees one button, not its settings.
  await expect(use).toBeVisible();
  await expect(section).toHaveCount(0);
  await use.click();
  await section.getByLabel('Note').fill('Use the sandbox');
  await section.getByLabel('Note').blur();
  await expect(page.getByText('Note saved')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: `Settings for ${name}` }).click();
  await expect(section.getByLabel('Note')).toHaveValue('Use the sandbox');
  await expect(use).toHaveCount(0);
});
