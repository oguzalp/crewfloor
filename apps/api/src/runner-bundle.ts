import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const root = path.resolve(import.meta.dirname, '../../..');
/** What a runner needs to install and start, with the lockfile that pins it. */
const FILES = ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', 'tsconfig.base.json'];
const FOLDERS = ['apps/runner', 'packages/shared', 'extensions'];

/** The files of the bundle, relative to the repository; never a dotfile, so never an `.env`. */
export async function bundleFiles(from = root) {
  const files = [...FILES];
  const walk = async (dir: string) => {
    const entries = await fs.readdir(path.join(from, dir), { withFileTypes: true });
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const name = `${dir}/${entry.name}`;
      if (entry.isDirectory()) await walk(name);
      else if (entry.isFile()) files.push(name);
    }
  };
  for (const folder of FOLDERS) await walk(folder);
  return files;
}

async function pack() {
  const tar = spawn('tar', ['-cf', '-', '-C', root, '-T', '-'], {
    // Without it, tar on macOS adds a `._` file beside every file.
    env: { ...process.env, COPYFILE_DISABLE: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const chunks: Buffer[] = [];
  let problem = '';
  tar.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
  tar.stderr.on('data', (chunk: Buffer) => (problem += chunk));
  const done = new Promise<number | null>((resolve, reject) => {
    tar.on('error', reject);
    tar.on('close', resolve);
  });
  tar.stdin.end(`${(await bundleFiles()).join('\n')}\n`);
  if ((await done) !== 0) throw new Error(`The runner could not be packed: ${problem.trim()}`);
  return gzipSync(Buffer.concat(chunks));
}

let packed: Promise<Buffer> | undefined;
/** The runner of this build as a tar.gz (#269). Packed once: the files of a build do not change. */
export function runnerBundle() {
  packed ??= pack().catch((e: unknown) => {
    packed = undefined;
    throw e;
  });
  return packed;
}
export const installScript = () => fs.readFile(path.join(root, 'apps/runner/install.sh'), 'utf8');
