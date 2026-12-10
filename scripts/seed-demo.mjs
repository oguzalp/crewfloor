/**
 * `pnpm seed:demo` (#189): a small demo team through the public API, so a fresh workspace shows
 * the org chart, task board, goal and budgets. No runs, no providers, no cost. Runs once: it stops
 * when the demo goal exists. Targets WEB_URL (default http://127.0.0.1:4311).
 */
import { signIn } from './sign-in.mjs';

const base = process.env.WEB_URL || 'http://127.0.0.1:4311';
const session = await signIn(base);

async function api(method, url, data) {
  const res = await fetch(`${base}/api/v1${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...session },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

const GOAL = 'Launch the public beta';
if ((await api('GET', '/goals')).some((g) => g.title === GOAL)) {
  console.log(`Demo data is already there ("${GOAL}" exists). Nothing to do.`);
  process.exit(0);
}
const departments = await api('GET', '/departments');
const department = async (name, sort) =>
  departments.find((d) => d.name === name) ?? (await api('POST', '/departments', { name, sort }));
const eng = await department('Engineering', 0);
const qa = await department('QA', 1);
const product = await department('Product', 6);
const agents = await api('GET', '/agents');
const agent = async (name, role, departmentId, reportsTo, runtime = 'claude') =>
  agents.find((a) => a.name === name) ??
  api('POST', '/agents', {
    name,
    role,
    departmentId,
    reportsTo,
    runtime,
    instructions: `Demo agent: ${role}.`,
  });
const lead = await agent('Ada', 'Tech lead', eng.id, null);
const dev = await agent('Linus', 'Developer', eng.id, lead.id, 'codex');
await agent('Grace', 'Developer', eng.id, lead.id);
await agent('Margaret', 'QA engineer', qa.id, lead.id);
const pm = await agent('Steve', 'Product manager', product.id, null);
await agent('Joan', 'Designer', product.id, pm.id);

const goal = await api('POST', '/goals', {
  title: GOAL,
  description: 'Everything a first outside user needs: sign-in, onboarding and docs.',
});
const tasks = [
  ['Write the onboarding checklist', 'done'],
  ['Add a password reset flow', 'review'],
  ['Fix the flaky export test', 'in_progress'],
  ['Design the empty states', 'in_progress'],
  ['Wait for the legal copy', 'blocked'],
  ['Publish the API reference', 'new'],
  ['Record a two-minute demo video', 'new'],
];
for (const [title, status] of tasks)
  await api('POST', '/tasks', {
    title,
    status,
    goalId: goal.id,
    description: `**${title}**\n\n- [ ] acceptance criteria agreed\n- [ ] tests pass\n`,
  });

await api('POST', '/budgets', {
  scope: 'workspace',
  scopeId: null,
  period: 'month',
  limitUsd: 100,
  warnPct: 80,
});
await api('POST', '/budgets', {
  scope: 'agent',
  scopeId: dev.id,
  period: 'month',
  limitUsd: 20,
  warnPct: 80,
});
console.log(`Demo data added to ${base}: 6 agents, 1 goal, ${tasks.length} tasks, 2 budgets.`);
