import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const commandLine = (pid) => {
  const r = spawnSync('ps', ['-ww', '-p', String(pid), '-o', 'command='], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout : null;
};

/**
 * The live host runner's pid, or null. After a reboot the pid file can name an unrelated process,
 * so the command line is checked too; a stale file is removed because the runner refuses to start
 * beside it. Where `ps` cannot tell, a live pid counts as the runner.
 */
export async function runnerPid(root, { kill = process.kill, describe = commandLine } = {}) {
  const file = path.join(root, '.local/runner/runner.pid');
  const pid = Number(await fs.readFile(file, 'utf8').catch(() => ''));
  if (!pid) return null;
  let alive = true;
  try {
    kill(pid, 0);
  } catch (e) {
    alive = e.code === 'EPERM';
  }
  const command = alive ? describe(pid) : null;
  if (alive && (command === null || command.includes('src/index.ts'))) return pid;
  await fs.rm(file, { force: true });
  return null;
}

/** Stops the runner and waits: it gives its runs 5 s to abort, then removes its own pid file. */
export async function stopRunner(root, timeoutMs = 10000) {
  const pid = await runnerPid(root);
  if (pid === null) return false;
  process.kill(pid, 'SIGTERM');
  const deadline = Date.now() + timeoutMs;
  while ((await runnerPid(root)) !== null) {
    if (Date.now() > deadline) throw new Error('Host runner did not stop');
    await new Promise((r) => setTimeout(r, 200));
  }
  return true;
}

/** Journal records still 'started' are commands the runner has not finished. */
export async function commandsInFlight(root) {
  const dir = path.join(root, '.local/runner/journal');
  const names = await fs.readdir(dir).catch(() => []);
  let count = 0;
  for (const name of names.filter((n) => n.endsWith('.json'))) {
    const record = await fs
      .readFile(path.join(dir, name), 'utf8')
      .then(JSON.parse)
      .catch(() => null);
    if (record?.state === 'started') count++;
  }
  return count;
}
