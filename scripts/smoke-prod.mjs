/**
 * Smoke test of a hosted stack through its proxy (#69), by images.yml and by hand after an upgrade:
 *   APP_TOKEN=... node scripts/smoke-prod.mjs [base] [--upgraded]
 * The first pass needs a fresh database. `--upgraded` runs it again on the same database after a
 * new image tag and also checks that the owner, earlier runners and projects survived.
 * It creates one runner (left offline) and one project per pass; run it on a staging or smoke stack.
 */
import { randomUUID } from 'node:crypto';
import { signIn, testAccount } from './sign-in.mjs';

const args = process.argv.slice(2);
const upgraded = args.includes('--upgraded');
const base = args.find((a) => !a.startsWith('--')) || 'http://127.0.0.1:8080';
const appToken = process.env.APP_TOKEN;
if (!appToken) throw new Error('Set APP_TOKEN to the stack’s token');

const check = (ok, what) => {
  if (!ok) throw new Error(`Smoke failed: ${what}`);
  console.log(`ok  ${what}`);
};
const call = (path, { method = 'GET', body, headers = session } = {}) =>
  fetch(`${base}/api/v1${path}`, {
    method,
    headers: { ...headers, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
let session = {};

const health = await call('/health');
check(health.ok, 'API health through the proxy');
const page = await fetch(base);
check(page.status < 500, `web page through the proxy (${page.status})`);
for (const [name, value] of [
  ['strict-transport-security', 'max-age=31536000'],
  ['x-frame-options', 'DENY'],
  ['referrer-policy', 'same-origin'],
])
  check(
    health.headers.get(name) === value && page.headers.get(name) === value,
    `${name}: ${value}`,
  );
// `/mcp` is a page in the browser and the endpoint of outside agents: the proxy tells them apart.
const appsPage = await fetch(`${base}/mcp`, { headers: { accept: 'text/html' } });
check(appsPage.headers.get('content-type')?.includes('text/html'), 'the Apps (MCP) page opens');
const mcpInit = { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} };
for (const [what, init] of [
  ['POST', { method: 'POST', body: JSON.stringify(mcpInit) }],
  ['GET with a token', { headers: { authorization: 'Bearer cf_pat_unknown' } }],
  ['GET for a stream', { headers: { accept: 'text/event-stream' } }],
]) {
  const answer = await fetch(`${base}/mcp`, init);
  check(answer.status === 401, `the MCP endpoint answers a ${what}`);
}

const { setupRequired } = await (await call('/auth/status')).json();
check(setupRequired === !upgraded, upgraded ? 'the owner survived' : 'fresh database asks setup');
session = await signIn(base, { appToken });
const login = await call('/auth/login', { method: 'POST', body: testAccount(), headers: {} });
check(/;\s*secure/i.test(login.headers.get('set-cookie') ?? ''), 'session cookie is Secure');

const name = `smoke-${Date.now()}`;
const created = await call('/runners', { method: 'POST', body: { name } });
check(created.status === 201, 'register a runner');
const { runner, token } = await created.json();
const bearer = { authorization: `Bearer ${token}` };
const beat = await call('/runner/heartbeat', {
  method: 'POST',
  body: { protocolVersion: 1, providers: {}, activeRunIds: [] },
  headers: bearer,
});
check(beat.ok, 'heartbeat with the cf_run_ token');
const runners = await (await call('/runners')).json();
check(runners.find((r) => r.id === runner.id)?.online, 'the runner shows online');
const older = runners.some((r) => r.name.startsWith('smoke-') && r.id !== runner.id);
check(older === upgraded, upgraded ? 'earlier runners survived' : 'no earlier runner');
check(
  (await call('/state', { headers: bearer })).status === 401,
  'a runner token cannot read /state',
);

const project = await call('/projects', {
  method: 'POST',
  body: { name, path: `/smoke/${name}`, runnerId: runner.id },
});
check(project.status === 201, 'create a project on the runner');
const { projects } = await (await call('/state')).json();
const smokeProjects = projects.filter((p) => p.name.startsWith('smoke-')).length;
check(
  upgraded ? smokeProjects >= 2 : smokeProjects === 1,
  `${smokeProjects} smoke project(s) kept`,
);

const runId = randomUUID();
const launch = await call('/runs', {
  method: 'POST',
  body: { projectId: (await project.json()).id, prompt: 'smoke', provider: 'claude' },
  headers: { ...session, 'idempotency-key': runId },
});
check(launch.status === 400, 'a connection-less launch is refused');
check((await call(`/runs/${runId}`)).status === 404, 'and no run row was created');
console.log('Smoke passed');
