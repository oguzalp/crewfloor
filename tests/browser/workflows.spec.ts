import { test, expect, type Page } from '@playwright/test';
import { choose } from './select';
import { signIn } from './sign-in';

const post = async (page: Page, url: string, data: object) => {
  const response = await page.request.post(`/api/v1${url}`, { data });
  expect(response.ok(), `${url}: ${await response.text()}`).toBeTruthy();
  return response.json();
};

const step = (page: Page, n: number) => page.getByRole('group', { name: `Step ${n}`, exact: true });

/**
 * A project, a role with one agent and a local task. The first step asks for approval, so its run
 * stays queued (reason `confirm`) and no runner ever executes this fixture.
 */
async function fixtures(page: Page, suffix: string) {
  const project = await post(page, '/projects', {
    name: `Workflow project ${suffix}`,
    path: `${process.cwd()}/test-results/workflow-${suffix}`,
  });
  const role = `Flow ${suffix}`;
  await post(page, '/agents', { name: `Wf${suffix}`, role, runtime: 'codex' });
  const task = await post(page, '/tasks', { title: `Workflow task ${suffix}` });
  return { project, role, task };
}

test('creates, edits, runs on a fixture task and cancels a workflow instance', async ({ page }) => {
  const suffix = Date.now().toString(36);
  await page.goto('/workflows');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Workflows', exact: true })).toBeVisible();
  const { project, role, task } = await fixtures(page, suffix);
  await page.reload();

  const name = `Flow ${suffix}`;
  await page.getByRole('button', { name: 'New workflow' }).click();
  const drawer = page.getByRole('dialog', { name: 'New workflow' });
  await drawer.getByLabel('Name', { exact: true }).fill(name);
  await choose(drawer.getByLabel('Project'), { label: project.name });
  await drawer.getByRole('button', { name: 'Add step' }).click();
  await drawer.getByRole('button', { name: 'Add step' }).click();
  const names = ['Develop', 'QA', 'Review'];
  for (const [i, stepName] of names.entries()) {
    await step(page, i + 1)
      .getByLabel(`Step ${i + 1} name`)
      .fill(stepName);
    await step(page, i + 1)
      .getByRole('combobox', { name: /^Role/ })
      .fill(role);
    await step(page, i + 1)
      .getByLabel('Prompt template')
      .fill('Workflow e2e fixture; do not execute');
  }
  await expect(step(page, 1)).toContainText(`Picks now: Wf${suffix} (idle)`);
  await step(page, 1).getByLabel('Ask for approval before this step').check();
  // A back to a later step is refused under its step before anything is saved.
  await choose(step(page, 1).getByLabel('Then'), { label: 'Back to: QA' });
  await drawer.getByRole('button', { name: 'Create workflow' }).click();
  await expect(step(page, 1).getByRole('alert')).toHaveText(
    '"QA" comes later; go back only to this or an earlier step',
  );
  await choose(step(page, 1).getByLabel('Then'), { label: 'Next: QA' });
  // #106: a status step with its targets, a review rule and its own words.
  await choose(step(page, 2).getByLabel('When the step ends'), { label: 'It reports a status' });
  await choose(step(page, 2).getByLabel('On success'), { label: 'Next: Review' });
  await choose(step(page, 2).getByLabel('On failed'), { label: 'Back to: Develop' });
  await expect(step(page, 2).getByLabel('On blocked')).toContainText('Escalate to me');
  await step(page, 2).getByLabel('warnings').check();
  await step(page, 2).getByText('Status words').click();
  await step(page, 2).getByLabel('Line starts with').fill('Result');
  await step(page, 2).getByLabel('Words for success').fill('ship it, lgtm');
  await step(page, 2).getByLabel('Words for success').blur();
  // #109: the refusal limit shows only for an unattended workflow.
  await expect(drawer.getByLabel('Stop after refused actions')).toHaveCount(0);
  await drawer.getByLabel('Run unattended (autonomous loop)').check();
  await drawer.getByLabel('Stop after refused actions').fill('3');
  await choose(drawer.getByLabel('When an action needs approval'), {
    label: "Let Claude's auto mode decide",
  });
  await drawer.getByRole('button', { name: 'Create workflow' }).click();
  await expect(drawer).toBeHidden();
  const created: {
    unattended: boolean;
    maxDenials: number;
    permissionReview: string;
    steps: { name: string; transition: object }[];
  } = await (await page.request.get(`/api/v1/workflows/${await workflowId(page, name)}`)).json();
  expect(created.steps.find((x) => x.name === 'QA')!.transition).toEqual({
    on_outcome: {
      success: { step: 'Review' },
      failed: { back: 'Develop' },
      words: { marker: 'Result', success: ['ship it', 'lgtm'] },
    },
    review_if: ['warnings'],
  });
  expect(created).toMatchObject({ unattended: true, maxDenials: 3, permissionReview: 'auto' });

  await page.reload();
  const card = page.getByRole('article', { name: `Workflow ${name}` });
  // #239: with nothing open the card is one line until its details are opened.
  await expect(card).toContainText('Nothing open');
  await card.getByRole('button', { name: `Details of ${name}` }).click();
  await expect(card.getByRole('list', { name: 'Steps' }).getByRole('listitem')).toHaveText(
    names.map((n) => `${n}${role}`),
  );
  await card.getByRole('button', { name, exact: true }).click();
  const editor = page.getByRole('dialog', { name });
  await editor.getByLabel('Loop limit').fill('5');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeHidden();
  const saved = await page.request.get(`/api/v1/workflows/${await workflowId(page, name)}`);
  expect((await saved.json()).loopLimit).toBe(5);
  await page.reload();

  await card.getByRole('switch', { name: `Enable ${name}` }).click();
  await expect(card.getByText('Active', { exact: true })).toBeVisible();
  await post(page, `/workflows/${await workflowId(page, name)}/instances`, { taskId: task.id });
  // The start's `handoff` event opens the card: Develop is the current step.
  await expect(card.getByRole('listitem').first()).toHaveAttribute('aria-current', 'step', {
    timeout: 2000,
  });
  const open = card.getByRole('list', { name: 'Open tasks' }).getByRole('listitem');
  await expect(open).toHaveCount(1);
  await expect(open).toContainText(`Workflow task ${suffix}`);
  await expect(open).toContainText('Develop');
  await expect(open).toContainText('needs your answer');

  // Cancelled: the task leaves the page and counts as finished.
  page.once('dialog', (d) => void d.accept());
  await open.getByRole('button', { name: /^Cancel the workflow on/ }).click();
  await expect(card).toContainText('Nothing open');
  await expect(card.getByRole('link', { name: '1 finished' })).toBeVisible();
  await expect(card).not.toContainText(`Workflow task ${suffix}`);

  await card.getByRole('switch', { name: `Enable ${name}` }).click();
  await expect(card.getByText('Off', { exact: true })).toBeVisible();
  await page.reload();
  await expect(card.getByRole('switch', { name: `Enable ${name}` })).not.toBeChecked();
});

async function workflowId(page: Page, name: string) {
  const all: { id: string; name: string }[] = await (
    await page.request.get('/api/v1/workflows')
  ).json();
  return all.find((w) => w.name === name)!.id;
}

test('saves a branch-on-label step that runs no agent (#27)', async ({ page }) => {
  const suffix = Date.now().toString(36);
  await page.goto('/workflows');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Workflows', exact: true })).toBeVisible();
  const { project, role } = await fixtures(page, suffix);
  await page.reload();

  const name = `Branch ${suffix}`;
  await page.getByRole('button', { name: 'New workflow' }).click();
  const drawer = page.getByRole('dialog', { name: 'New workflow' });
  await drawer.getByLabel('Name', { exact: true }).fill(name);
  await choose(drawer.getByLabel('Project'), { label: project.name });
  await drawer.getByRole('button', { name: 'Add step' }).click();
  await step(page, 1).getByLabel('Step 1 name').fill('Triage');
  await choose(step(page, 1).getByLabel('Runs on'), { label: 'Branch on a label (no agent)' });
  await expect(step(page, 1).getByLabel('Prompt template')).toHaveCount(0);
  await step(page, 1).getByLabel('Task has the label').fill('needs-scoping');
  await step(page, 2).getByLabel('Step 2 name').fill('Develop');
  await step(page, 2).getByRole('combobox', { name: /^Role/ }).fill(role);
  await step(page, 2).getByLabel('Prompt template').fill('Workflow e2e fixture; do not execute');
  await choose(step(page, 1).getByLabel('If not'), { label: 'Next: Develop' });
  // #78: a human is a target like End.
  await choose(step(page, 2).getByLabel('Then'), { label: 'Escalate to me' });
  await drawer.getByRole('button', { name: 'Create workflow' }).click();
  await expect(drawer).toBeHidden();

  await page.reload();
  const card = page.getByRole('article', { name: `Workflow ${name}` });
  // #239: with nothing open the card is one line until its details are opened.
  await expect(card).toContainText('Nothing open');
  await card.getByRole('button', { name: `Details of ${name}` }).click();
  await expect(card.getByRole('list', { name: 'Steps' }).getByRole('listitem')).toHaveText([
    'TriageLabel: needs-scoping',
    `Develop${role}`,
  ]);
  const saved: { steps: { targetKind: string; transition: object }[] } = (
    await (await page.request.get('/api/v1/workflows')).json()
  ).find((w: { name: string }) => w.name === name);
  expect(saved.steps[0]).toMatchObject({
    targetKind: 'branch',
    transition: {
      on_label: { label: 'needs-scoping', yes: { end: true }, no: { step: 'Develop' } },
    },
  });
  expect(saved.steps[1].transition).toEqual({ on_complete: { escalate: true } });
});

test('saves a parallel step whose branches run at once (#139)', async ({ page }) => {
  const suffix = Date.now().toString(36);
  await page.goto('/workflows');
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Workflows', exact: true })).toBeVisible();
  const { project, role } = await fixtures(page, suffix);
  await page.reload();

  const name = `Parallel ${suffix}`;
  await page.getByRole('button', { name: 'New workflow' }).click();
  const drawer = page.getByRole('dialog', { name: 'New workflow' });
  await drawer.getByLabel('Name', { exact: true }).fill(name);
  await choose(drawer.getByLabel('Project'), { label: project.name });
  await step(page, 1).getByLabel('Step 1 name').fill('Checks');
  await choose(step(page, 1).getByLabel('Runs on').first(), { label: 'Run branches in parallel' });
  await expect(step(page, 1).getByLabel('Prompt template')).toHaveCount(0);
  const branch = (n: number) => step(page, 1).getByRole('group', { name: `Branch ${n}` });
  await branch(1).getByLabel('Branch 1 name').fill('QA');
  await branch(1).getByRole('combobox', { name: /^Role/ }).fill(role);
  await branch(2).getByLabel('Branch 2 name').fill('Security');
  await branch(2).getByRole('combobox', { name: /^Role/ }).fill(role);
  await expect(step(page, 1).getByRole('button', { name: 'Remove branch 1' })).toBeDisabled();
  await drawer.getByRole('button', { name: 'Create workflow' }).click();
  await expect(drawer).toBeHidden();

  await page.reload();
  const card = page.getByRole('article', { name: `Workflow ${name}` });
  // #239: with nothing open the card is one line until its details are opened.
  await expect(card).toContainText('Nothing open');
  await card.getByRole('button', { name: `Details of ${name}` }).click();
  await expect(card.getByRole('list', { name: 'Steps' }).getByRole('listitem')).toHaveText([
    'ChecksQA ‖ Security',
  ]);
  const saved: { steps: { targetKind: string; branches: { name: string }[] }[] } = (
    await (await page.request.get('/api/v1/workflows')).json()
  ).find((w: { name: string }) => w.name === name);
  expect(saved.steps[0]).toMatchObject({ targetKind: 'parallel' });
  expect(saved.steps[0].branches.map((b) => b.name)).toEqual(['QA', 'Security']);
});
