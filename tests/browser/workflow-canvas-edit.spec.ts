import { test, expect, type Page } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

const api = async (page: Page, method: string, url: string, data?: object) => {
  const response = await page.request.fetch(`/api/v1${url}`, { method, data });
  expect(response.ok(), `${url}: ${await response.text()}`).toBeTruthy();
  return response.json();
};

/** Drags a step's route chip onto another step's top (in) handle. */
async function connect(page: Page, from: string, route: string, to: string) {
  const node = (name: string) =>
    page.locator('.react-flow__node', {
      has: page.getByRole('button', { name: new RegExp(`^Step ${name},`) }),
    });
  const chip = node(from).locator('.flow-slot', { hasText: new RegExp(`^${route}$`) });
  const target = node(to).locator('.flow-handle-in');
  const a = (await chip.boundingBox())!;
  const b = (await target.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
}

test('builds a Develop → QA loop on the canvas, with undo, and saves it (#133)', async ({
  page,
}) => {
  const suffix = Date.now().toString(36);
  await page.goto('/workflows');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Workflows', exact: true })).toBeVisible();
  const project = await api(page, 'POST', '/projects', {
    name: `Canvas project ${suffix}`,
    path: `${process.cwd()}/test-results/canvas-${suffix}`,
  });
  const workflow = await api(page, 'POST', '/workflows', {
    name: `Canvas ${suffix}`,
    projectId: project.id,
    steps: [
      {
        name: 'Develop',
        targetKind: 'role',
        target: `Nobody ${suffix}`,
        promptTemplate: 'Canvas fixture; do not execute',
        transition: { on_complete: { end: true } },
      },
    ],
  });
  await page.goto(`/workflows/${workflow.id}`);
  await page.getByRole('button', { name: 'Edit on canvas' }).click();
  const diagram = page.getByRole('figure', { name: 'Workflow diagram' });

  // A role step after Develop takes Develop's route to End; its panel opens.
  await diagram.getByRole('button', { name: /^Step Develop,/ }).click();
  await page.getByRole('button', { name: 'Add role step' }).click();
  const panel = page.getByRole('complementary', { name: /^Edit step/ });
  await panel.getByLabel('Step 2 name').fill('QA');
  await panel.getByRole('combobox', { name: 'Role', exact: true }).fill(`Nobody ${suffix}`);
  await choose(panel.getByLabel('When the step ends'), { label: 'It reports a status' });
  await choose(panel.getByLabel('On success'), { label: 'End the workflow' });
  await choose(panel.getByLabel('On failed'), { label: 'End the workflow' });
  await expect(diagram.getByRole('button', { name: /^Step QA,/ })).toBeVisible();

  // Drawing QA's failed route up to Develop makes a loop; undo and redo walk it back and forth.
  await connect(page, 'QA', 'failed', 'Develop');
  const loop = diagram.getByText(/failed · loop ≤ 3/);
  await expect(loop).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(loop).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(loop).toBeVisible();

  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Edit on canvas' })).toBeVisible();
  const saved = await api(page, 'GET', `/workflows/${workflow.id}`);
  expect(saved.steps.map((s: any) => [s.name, s.transition])).toEqual([
    ['Develop', { on_complete: { step: 'QA' } }],
    ['QA', { on_outcome: { success: { end: true }, failed: { back: 'Develop' } } }],
  ]);
  expect(saved.steps[0].id).toBe(workflow.steps[0].id);
});

test('moves a step, deletes a route and returns to the auto layout (#133)', async ({ page }) => {
  const suffix = Date.now().toString(36);
  await page.goto('/workflows');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Workflows', exact: true })).toBeVisible();
  const project = await api(page, 'POST', '/projects', {
    name: `Canvas move ${suffix}`,
    path: `${process.cwd()}/test-results/canvas-move-${suffix}`,
  });
  const step = (name: string, transition: object) => ({
    name,
    targetKind: 'role',
    target: `Nobody ${suffix}`,
    promptTemplate: 'Canvas fixture; do not execute',
    transition,
  });
  const workflow = await api(page, 'POST', '/workflows', {
    name: `Canvas move ${suffix}`,
    projectId: project.id,
    steps: [
      step('Develop', { on_complete: { step: 'QA' }, on_handoff: { step: 'QA' } }),
      step('QA', { on_complete: { end: true } }),
    ],
  });
  await page.goto(`/workflows/${workflow.id}`);
  await page.getByRole('button', { name: 'Edit on canvas' }).click();
  const diagram = page.getByRole('figure', { name: 'Workflow diagram' });

  // Arrow keys move a focused step by 8 px; the place is saved with the workflow.
  const qa = diagram.getByRole('button', { name: /^Step QA,/ });
  await qa.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  // Selecting the Develop → QA edge and pressing Delete removes both of its routes.
  const [develop, qaStep] = workflow.steps;
  const edge = page.getByTestId(`rf__edge-${develop.id}->${qaStep.id}`);
  await expect(diagram.locator('.flow-edge-label', { hasText: 'hand-off' })).toBeVisible();
  await edge.locator('.react-flow__edge-interaction').click({ force: true });
  await page.keyboard.press('Delete');
  await expect(edge).toHaveCount(0);
  await expect(diagram.getByRole('button', { name: /^Step QA,.*not reachable/ })).toBeVisible();
  // Develop now has no route at all: it is marked and Save waits until the draft is valid.
  await expect(
    diagram.getByRole('button', { name: /^Step Develop,.*A step needs a transition/ }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(edge).toHaveCount(1);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Edit on canvas' })).toBeVisible();
  let saved = await api(page, 'GET', `/workflows/${workflow.id}`);
  expect(saved.steps[1].canvas).not.toBeNull();
  expect(saved.steps[0].canvas).toBeNull();

  await page.getByRole('button', { name: 'Edit on canvas' }).click();
  await page.getByRole('button', { name: 'Auto layout' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Edit on canvas' })).toBeVisible();
  saved = await api(page, 'GET', `/workflows/${workflow.id}`);
  expect(saved.steps.map((s: any) => s.canvas)).toEqual([null, null]);
});

test('adds the step that opens the pull request (#279)', async ({ page }) => {
  const suffix = Date.now().toString(36);
  await page.goto('/workflows');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Workflows', exact: true })).toBeVisible();
  const project = await api(page, 'POST', '/projects', {
    name: `Open PR project ${suffix}`,
    path: `${process.cwd()}/test-results/open-pr-${suffix}`,
  });
  const workflow = await api(page, 'POST', '/workflows', {
    name: `Open PR ${suffix}`,
    projectId: project.id,
    steps: [
      {
        name: 'Develop',
        targetKind: 'role',
        target: `Nobody ${suffix}`,
        promptTemplate: 'Canvas fixture; do not execute',
        transition: { on_complete: { end: true } },
      },
    ],
  });
  await page.goto(`/workflows/${workflow.id}`);
  await page.getByRole('button', { name: 'Edit on canvas' }).click();
  const diagram = page.getByRole('figure', { name: 'Workflow diagram' });
  await diagram.getByRole('button', { name: /^Step Develop,/ }).click();
  await page.getByRole('button', { name: 'Add open pull request' }).click();
  const panel = page.getByRole('complementary', { name: /^Edit step/ });
  await panel.getByLabel('Step 2 name').fill('Open PR');
  await expect(panel.getByText('The steps before it only commit.')).toBeVisible();
  await expect(panel.getByLabel('Prompt template')).toHaveCount(0);
  await expect(diagram.getByRole('button', { name: /^Step Open PR,/ })).toBeVisible();
  if (process.env.SHOT_DIR)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/open-pr-step.png` });
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Edit on canvas' })).toBeVisible();
  const saved = await api(page, 'GET', `/workflows/${workflow.id}`);
  expect(saved.steps.map((s: any) => [s.targetKind, s.transition])).toEqual([
    ['role', { on_complete: { step: 'Open PR' } }],
    ['open_pr', { on_complete: { end: true } }],
  ]);
});
