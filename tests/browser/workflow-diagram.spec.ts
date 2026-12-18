import { test, expect, type Page } from '@playwright/test';
import { signIn } from './sign-in';

const post = async (page: Page, url: string, data: object) => {
  const response = await page.request.post(`/api/v1${url}`, { data });
  expect(response.ok(), `${url}: ${await response.text()}`).toBeTruthy();
  return response.json();
};

/** #129: a Develop → Review (failed back to Develop) → Merge workflow, never started. */
async function fixture(page: Page, suffix: string) {
  const project = await post(page, '/projects', {
    name: `Diagram project ${suffix}`,
    path: `${process.cwd()}/test-results/diagram-${suffix}`,
  });
  const step = (name: string, transition: object, targetKind = 'role') => ({
    name,
    targetKind,
    target: targetKind === 'role' ? `Nobody ${suffix}` : 'merge',
    promptTemplate: `${name} fixture; do not execute`,
    transition,
  });
  return post(page, '/workflows', {
    name: `Diagram ${suffix}`,
    projectId: project.id,
    steps: [
      step('Develop', { on_complete: { step: 'Review' } }),
      step('Review', { on_outcome: { success: { step: 'Merge' }, failed: { back: 'Develop' } } }),
      step('Merge', { on_complete: { end: true } }, 'merge_gate'),
    ],
  });
}

test('opens a workflow as a diagram, shows its routes and a step’s details', async ({ page }) => {
  const suffix = Date.now().toString(36);
  await page.goto('/workflows');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Workflows', exact: true })).toBeVisible();
  const workflow = await fixture(page, suffix);
  await page.reload();

  const card = page.getByRole('article', { name: `Workflow ${workflow.name}` });
  await card.getByRole('link', { name: 'Diagram' }).click();
  await expect(page).toHaveURL(new RegExp(`/workflows/${workflow.id}$`));
  await expect(page.getByRole('heading', { name: workflow.name })).toBeVisible();

  const diagram = page.getByRole('figure', { name: 'Workflow diagram' });
  for (const name of ['Develop', 'Review', 'Merge'])
    await expect(diagram.getByRole('button', { name: new RegExp(`^Step ${name},`) })).toBeVisible();
  await expect(diagram.getByText('Start', { exact: true })).toBeVisible();
  await expect(diagram.getByText('End', { exact: true })).toBeVisible();
  // Review's failed route loops back, and its unrouted blocked report escalates to a person.
  await expect(diagram.getByText('failed · loop ≤ 3')).toBeVisible();
  await expect(diagram.getByText('Person', { exact: true })).toBeVisible();

  await diagram.getByRole('button', { name: /^Step Review,/ }).click();
  const details = page.getByRole('complementary', { name: 'Step Review details' });
  await expect(details.getByText('back to Develop')).toBeVisible();
  await details.getByRole('button', { name: 'Edit step' }).click();
  const drawer = page.getByRole('dialog', { name: workflow.name });
  await expect(drawer.getByLabel('Step 2 name')).toBeFocused();
  await drawer.getByRole('button', { name: 'Cancel' }).click();

  await page.getByText('Steps as text').click();
  await expect(page.getByRole('list', { name: 'Steps and routes' })).toContainText(
    'failed → back to Develop',
  );
});
