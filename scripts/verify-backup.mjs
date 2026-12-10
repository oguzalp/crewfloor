import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
const file = process.argv[2];
if (!file) throw new Error('Pass a SQL backup file');
const name = `am_restore_${randomBytes(6).toString('hex')}_test`;
function docker(args, options = {}) {
  const r = spawnSync('docker', ['compose', 'exec', '-T', 'db', ...args], {
    encoding: 'utf8',
    ...options,
  });
  if (r.status !== 0) throw new Error(r.stderr || 'Docker command failed');
  return r.stdout;
}
docker(['createdb', '-U', 'agent', name]);
try {
  const input = await fs.open(file, 'r');
  try {
    docker(['psql', '-v', 'ON_ERROR_STOP=1', '-U', 'agent', '-d', name], {
      stdio: [input.fd, 'pipe', 'pipe'],
    });
  } finally {
    await input.close();
  }
  const counts = JSON.parse(
    docker([
      'psql',
      '-U',
      'agent',
      '-d',
      name,
      '-tA',
      '-c',
      "SELECT json_build_object('runs',(SELECT count(*) FROM runs),'events',(SELECT count(*) FROM events),'tasks',(SELECT count(*) FROM tasks),'schemaVersion',(SELECT max(version) FROM schema_migrations));",
    ]),
  );
  if (counts.schemaVersion !== 1) throw new Error('Restored schema did not match');
  console.log('PASS: backup restored into an isolated scratch database', counts);
} finally {
  docker(['dropdb', '-U', 'agent', name]);
}
