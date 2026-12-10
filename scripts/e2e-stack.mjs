/**
 * The browser tests' own stack (#189): API, worker and web on ports 4320/4321 against a separate
 * `<db>_e2e` database in the same PostgreSQL, so test fixtures never land in the database the
 * app uses. No host runner: the specs post runner events and heartbeats themselves.
 * Started by Playwright's webServer (reused when already up); `node scripts/e2e-stack.mjs` runs it alone.
 */
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { e2eDatabase } from './e2e-db.mjs';

const root = path.resolve(import.meta.dirname, '..');
process.chdir(root);
const { base, name, url } = e2eDatabase();
const API = 4320;
const WEB = 4321;

const postgres = createRequire(path.join(root, 'apps/api/package.json'))('postgres');
const admin = postgres(base, { max: 1, onnotice: () => {} });
// Starts empty: with no runner, old pending commands pile up and hide new ones (#227).
// `name` always ends in `_e2e`, so this can never drop the app's database.
await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
await admin.unsafe(`CREATE DATABASE "${name}"`);
await admin.end();

const env = {
  ...process.env,
  DATABASE_URL: url,
  PORT: String(API),
  API_URL: `http://127.0.0.1:${API}`,
  API_INTERNAL_URL: `http://127.0.0.1:${API}`,
  WEB_ORIGIN: `http://127.0.0.1:${WEB}`,
  // Separate build folder, so it runs beside `pnpm dev` on 4311.
  NEXT_DIST_DIR: '.next-e2e',
};
const migrated = spawnSync(process.execPath, ['--import', 'tsx', 'apps/api/src/migrate.ts'], {
  env,
  stdio: 'inherit',
});
if (migrated.status !== 0) process.exit(migrated.status || 1);

const children = [
  [root, ['--import', 'tsx', 'apps/api/src/index.ts']],
  [root, ['--import', 'tsx', 'apps/api/src/worker.ts']],
  [
    path.join(root, 'apps/web'),
    [
      'node_modules/next/dist/bin/next',
      'dev',
      '--webpack',
      '--hostname',
      '127.0.0.1',
      '--port',
      String(WEB),
    ],
  ],
].map(([cwd, args]) => spawn(process.execPath, args, { cwd, env, stdio: 'inherit' }));
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
}
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, stop);
for (const child of children)
  child.on('exit', (code) => {
    if (!stopping && code !== 0) {
      process.exitCode = code || 1;
      stop();
    }
  });
