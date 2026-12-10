import { spawn } from 'node:child_process';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const children = [
  ['--import', 'tsx', 'apps/api/src/index.ts'],
  ['--import', 'tsx', 'apps/api/src/worker.ts'],
  ['--import', 'tsx', 'apps/runner/src/index.ts'],
  [
    'node_modules/next/dist/bin/next',
    'dev',
    '--webpack',
    '--hostname',
    '127.0.0.1',
    '--port',
    '4311',
  ],
].map((args, i) =>
  spawn(process.execPath, args, {
    cwd: i === 3 ? path.join(root, 'apps/web') : root,
    stdio: 'inherit',
  }),
);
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
