import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { root, runnerConfig } from '../apps/runner/src/config.js';
import { signIn } from './sign-in.mjs';

const exec = promisify(execFile);
const api = runnerConfig.api + '/api/v1';
const session = await signIn(runnerConfig.api);
async function request(endpoint: string, body?: unknown) {
  const response = await fetch(api + endpoint, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...session,
      'Content-Type': 'application/json',
      'Idempotency-Key': randomUUID(),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}
const fixture = path.join(root, '.local', 'verification-project');
await fs.mkdir(fixture, { recursive: true });
try {
  await exec('git', ['-C', fixture, 'rev-parse', '--verify', 'HEAD']);
} catch {
  await exec('git', ['init', fixture]);
  await fs.writeFile(
    path.join(fixture, 'README.md'),
    '# Crewfloor live verification\n\nThis isolated repository is used only for real provider acceptance checks.\n',
  );
  await exec('git', ['-C', fixture, 'add', 'README.md']);
  await exec('git', [
    '-C',
    fixture,
    '-c',
    'user.name=Crewfloor Test',
    '-c',
    'user.email=verification@example.invalid',
    'commit',
    '-m',
    'Initialize verification fixture',
  ]);
}
const snapshot = await request('/state');
const project =
  snapshot.projects.find((p: any) => p.path === fixture) ||
  (await request('/projects', { name: 'Verification workspace', path: fixture }));
const selected = process.argv.find((x) => x.startsWith('--provider='))?.split('=')[1];
const providers = selected ? [selected] : ['codex', 'claude'];
// OpenRouter runs only through an agent with an OpenRouter connection; the user picks the model.
const agentId = process.argv.find((x) => x.startsWith('--agent='))?.split('=')[1];
const report: any[] = [];
for (const provider of providers) {
  if (!['codex', 'claude', 'openrouter'].includes(provider))
    throw new Error('Choose --provider=codex, --provider=claude or --provider=openrouter');
  const loop = provider === 'openrouter';
  if (loop && !agentId) throw new Error('OpenRouter needs --agent=<id> of an OpenRouter agent');
  const write = !loop && process.argv.includes('--write');
  const prompt = write
    ? 'Create verification.txt containing exactly CREWFLOOR_VERIFIED and a newline. Do not change any other file. Then reply exactly CREWFLOOR_OK.'
    : 'Reply exactly CREWFLOOR_OK. Do not run tools, delegate work, or change files.';
  const run = await request(
    '/runs',
    loop ? { projectId: project.id, agentId, prompt } : { projectId: project.id, provider, prompt },
  );
  console.log(`${provider}: queued real verification run ${run.id}`);
  const deadline = Date.now() + 180000;
  let details: any;
  while (Date.now() < deadline) {
    details = await request(`/runs/${run.id}`);
    if (['completed', 'failed', 'cancelled', 'interrupted'].includes(details.run.status)) break;
    if (details.run.status === 'waiting_approval') {
      console.log(
        `${provider}: needs user approval in the application; this script does not auto-approve tools.`,
      );
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (!['completed', 'failed', 'cancelled', 'interrupted'].includes(details.run.status)) {
    await request(`/runs/${run.id}/cancel`, {});
    report.push({
      provider,
      runId: run.id,
      status: 'failed',
      reason: 'Verification timeout; cancellation requested',
    });
    continue;
  }
  const text = details.events
    .filter((e: any) => e.type === 'message')
    .map((e: any) => e.data.text || '')
    .join('');
  const fileVerified =
    !write ||
    (await fs
      .readFile(path.join(details.run.worktree || fixture, 'verification.txt'), 'utf8')
      .catch(() => '')) === 'CREWFLOOR_VERIFIED\n';
  const originalPreserved = !(await fs
    .access(path.join(fixture, 'verification.txt'))
    .then(() => true)
    .catch(() => false));
  const success =
    details.run.status === 'completed' &&
    text.includes('CREWFLOOR_OK') &&
    // The loop has no session or worktree; its evidence is the reported usage.
    (loop ? details.usage?.status === 'reported' : details.run.sessionId && details.run.worktree) &&
    fileVerified &&
    originalPreserved;
  report.push({
    provider,
    runId: run.id,
    status: success ? 'passed' : 'failed',
    eventCount: details.events.length,
    messageCaptured: text.includes('CREWFLOOR_OK'),
    sessionPersisted: !!details.run.sessionId,
    usageStatus: details.usage?.status,
    worktreeIsolated: details.run.worktree !== fixture,
    fileVerified,
    originalPreserved,
    error: details.run.error,
  });
  console.log(
    `${provider}: ${success ? 'PASS' : 'FAIL'}; ${details.events.length} persisted events, status ${details.run.status}`,
  );
}
const oldReport = await fs
  .readFile(path.join(root, '.local', 'live-verification.json'), 'utf8')
  .then(JSON.parse)
  .catch(() => ({ results: [] }));
await fs.writeFile(
  path.join(root, '.local', 'live-verification.json'),
  JSON.stringify(
    {
      at: new Date().toISOString(),
      results: [
        ...oldReport.results.filter((r: any) => !providers.includes(r.provider)),
        ...report,
      ],
    },
    null,
    2,
  ),
);
if (report.some((r) => r.status === 'failed')) process.exitCode = 1;
