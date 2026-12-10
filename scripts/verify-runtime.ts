import { randomUUID } from 'node:crypto';
import { runnerConfig } from '../apps/runner/src/config.js';
import { signIn } from './sign-in.mjs';
const api = runnerConfig.api + '/api/v1';
const session = await signIn(runnerConfig.api);
async function request(endpoint: string, body?: unknown) {
  const r = await fetch(api + endpoint, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...session,
      'Content-Type': 'application/json',
      'Idempotency-Key': randomUUID(),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error);
  return data;
}
const status = await fetch(api + '/state');
if (status.status !== 401) throw new Error('Unauthenticated state request was not rejected');
const origin = await fetch(api + '/state', {
  headers: { cookie: session.cookie, Origin: 'https://untrusted.example' },
});
if (origin.status !== 403) throw new Error('Unexpected origin accepted');
const runner = await fetch(api + '/runner/commands');
if (runner.status !== 401) throw new Error('Runner command endpoint was not protected');
console.log('PASS: browser authentication, origin validation, and runner authentication');
async function firstEvent(after: number) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const r = await fetch(`${api}/events?after=${after}`, {
      headers: { cookie: session.cookie },
      signal: controller.signal,
    });
    const reader = r.body!.getReader();
    let text = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) throw new Error('SSE ended');
      text += new TextDecoder().decode(value);
      const match = /id: (\d+)\ndata: (.+)\n\n/.exec(text);
      if (match) return { id: Number(match[1]), event: JSON.parse(match[2]) };
    }
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}
const first = await firstEvent(0),
  second = await firstEvent(first.id);
if (second.id <= first.id) throw new Error('SSE replay returned an old event');
console.log('PASS: SSE reconnect resumes after the last event cursor');
if (process.argv.includes('--continue')) {
  const state = await request('/state');
  const previous = state.runs.find(
    (r: any) =>
      r.provider === 'codex' &&
      r.status === 'completed' &&
      r.sessionId &&
      r.worktree &&
      state.projects.find((p: any) => p.id === r.projectId)?.name === 'Verification workspace',
  );
  if (!previous) throw new Error('Run the Codex live verification first');
  const run = await request(`/runs/${previous.id}/continue`, {
    prompt: 'Reply exactly CONTINUATION_VERIFIED. Do not change files or run tools.',
  });
  const deadline = Date.now() + 180000;
  let detail: any;
  while (Date.now() < deadline) {
    detail = await request(`/runs/${run.id}`);
    if (['completed', 'failed', 'cancelled', 'interrupted'].includes(detail.run.status)) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (
    detail.run.status !== 'completed' ||
    detail.run.sessionId !== previous.sessionId ||
    detail.run.worktree !== previous.worktree
  )
    throw new Error(`Continuation failed: ${detail.run.error || detail.run.status}`);
  console.log('PASS: real Codex continuation reused its session and worktree');
}
