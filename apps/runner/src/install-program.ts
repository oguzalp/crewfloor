import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

/**
 * Installs a program that a run needs and the runner's machine does not have, after a person
 * allowed it. Everything goes into one folder of the runner's user, without administrator rights.
 * Imports no runner config: the platform MCP server uses it too (platform-mcp.ts).
 */
const run = promisify(execFile);
const INSTALL_TIMEOUT_MS = 10 * 60_000;
const NAME = /^[A-Za-z0-9][\w.+-]{0,39}$/;
const VERSION = /^[A-Za-z0-9][\w.+-]{0,39}$/;

/** Programs that come as an npm package: no download besides npm itself. */
const npmPackages: Record<string, string> = {
  pnpm: 'pnpm',
  yarn: 'yarn',
  sf: '@salesforce/cli',
};
/** Programs whose name differs from the tool that brings them, in mise's registry. */
const toolOf: Record<string, string> = {
  mvn: 'maven',
  javac: 'java',
  jar: 'java',
  python3: 'python',
  pip: 'python',
  pip3: 'python',
  cargo: 'rust',
  rustc: 'rust',
  npm: 'node',
  npx: 'node',
  bunx: 'bun',
  uvx: 'uv',
  gem: 'ruby',
  bundle: 'ruby',
};
/** These need an administrator of the machine, so asking would only end in an error. */
const needsAdmin = new Set(['docker', 'podman', 'gcc', 'g++', 'cc', 'clang', 'sudo', 'systemctl']);

export type InstallPlan = {
  program: string;
  tool: string;
  version: string;
  npm?: string;
};

export const binFolder = (dir: string) => path.join(dir, 'bin');

/** Whether the shell would find it. */
export async function onPath(program: string, paths = process.env.PATH ?? '') {
  for (const dir of paths.split(path.delimiter).filter(Boolean)) {
    const file = path.join(dir, program);
    const found = await fs.access(file, constants.X_OK).then(
      () => fs.stat(file).then((x) => x.isFile()),
      () => false,
    );
    if (found) return true;
  }
  return false;
}

/** The program a failed command missed, from what the shell, `env` or `make` printed. */
export async function missingProgram(output: string) {
  const patterns = [
    /(?:^|[\s:])([\w.+-]+): (?:command )?not found\s*$/gm,
    /\benv: ['‘]?([\w.+-]+)['’]?: No such file or directory/g,
    /\bmake(?:\[\d+\])?: ([\w.+-]+): No such file or directory/g,
  ];
  const names = patterns.flatMap((p) => [...output.matchAll(p)].map((m) => m[1]));
  for (const name of new Set(names)) if (NAME.test(name) && !(await onPath(name))) return name;
  return null;
}

/** The version the project asks for. Its files are not trusted: only a plain version counts. */
async function projectVersion(tool: string, cwd: string) {
  const read = (file: string) => fs.readFile(path.join(cwd, file), 'utf8').catch(() => '');
  const found: (string | undefined)[] = [];
  const pkg = (await read('package.json')).match(/"packageManager"\s*:\s*"([a-z]+)@([^"+]+)/);
  if (pkg?.[1] === tool) found.push(pkg[2]);
  for (const line of (await read('.tool-versions')).split('\n')) {
    const [name, version] = line.trim().split(/\s+/);
    if (name === tool) found.push(version);
  }
  found.push((await read(`.${tool}-version`)).trim());
  if (tool === 'node') found.push((await read('.nvmrc')).trim().replace(/^v(?=\d)/, ''));
  return found.find((x) => x && VERSION.test(x)) ?? 'latest';
}

/** How to get a program, or null when Crewfloor cannot install it. */
export async function installPlan(program: string, cwd: string): Promise<InstallPlan | null> {
  if (!NAME.test(program) || needsAdmin.has(program) || process.platform === 'win32') return null;
  const tool = toolOf[program] ?? program;
  const version = await projectVersion(tool, cwd);
  if (!Object.hasOwn(npmPackages, program)) return { program, tool, version };
  // Yarn 2 and newer have their own package name.
  const berry = program === 'yarn' && /^([2-9]|\d{2,})\./.test(version);
  return { program, tool, version, npm: berry ? '@yarnpkg/cli-dist' : npmPackages[program] };
}

/** The question on the approval card. */
export function installQuestion(plan: InstallPlan, dir: string) {
  const what = plan.version === 'latest' ? 'the newest version' : `version ${plan.version}`;
  const from = plan.npm ? `the npm package ${plan.npm}` : `${plan.tool}, through mise`;
  return `Install ${plan.program} on the runner's machine? It is missing there and this run needs it. Crewfloor would install ${what} (${from}) in ${dir}, without administrator rights. Other runs on this machine can use it too.`;
}

const TAIL = 2000;
async function command(file: string, args: string[], dir: string, env: NodeJS.ProcessEnv) {
  // Its own folder, so no configuration of a project or a run is read.
  const options = { cwd: dir, env, timeout: INSTALL_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 };
  try {
    return (await run(file, args, options)).stdout;
  } catch (e: any) {
    const why = e.killed ? 'timed out' : e.code === 'ENOENT' ? `${file} was not found` : 'failed';
    const tail = `${e.stderr ?? ''}`.trim().slice(-TAIL);
    throw new Error(`${path.basename(file)} ${args[0]} ${why}${tail ? `:\n${tail}` : ''}`, {
      cause: e,
    });
  }
}

/** A small starter per program, so links between an installed tool's own files keep working. */
async function linkPrograms(folders: string[], dir: string) {
  const bin = binFolder(dir);
  await fs.mkdir(bin, { recursive: true });
  for (const folder of folders)
    for (const name of await fs.readdir(folder)) {
      const target = path.join(folder, name);
      if (!NAME.test(name) || !(await onPath(name, folder))) continue;
      const temporary = path.join(bin, `.${name}.${process.pid}`);
      const quoted = `'${target.replaceAll("'", "'\\''")}'`;
      await fs.writeFile(temporary, `#!/bin/sh\nexec ${quoted} "$@"\n`, { mode: 0o755 });
      await fs.rename(temporary, path.join(bin, name));
    }
}

/**
 * Installs what the plan says. Throws with the installer's own words; what was downloaded so far
 * stays in the folder and the next try goes on from there.
 */
export async function installProgram(plan: InstallPlan, dir: string, base = process.env) {
  await fs.mkdir(dir, { recursive: true });
  // The npm next to this Node.js: a service's PATH may have neither of them.
  const own = path.dirname(process.execPath);
  const env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(Object.entries(base).filter(([k]) => !k.startsWith('CREWFLOOR_'))),
    PATH: [base.PATH, binFolder(dir), own].filter(Boolean).join(path.delimiter),
  };
  const npm = async (spec: string, folder: string) => {
    const prefix = path.join(dir, folder);
    await command('npm', ['install', '--global', '--prefix', prefix, spec], dir, env);
    return path.join(prefix, 'bin');
  };
  if (plan.npm) await linkPrograms([await npm(`${plan.npm}@${plan.version}`, 'npm')], dir);
  else {
    const mise = path.join(await npm('mise@latest', 'mise'), 'mise');
    const spec = `${plan.tool}@${plan.version}`;
    const own = {
      ...env,
      MISE_YES: '1',
      MISE_DATA_DIR: path.join(dir, 'mise-data'),
      MISE_CONFIG_DIR: path.join(dir, 'mise-config'),
      MISE_CACHE_DIR: path.join(dir, 'mise-cache'),
      MISE_STATE_DIR: path.join(dir, 'mise-state'),
      MISE_CEILING_PATHS: path.dirname(dir),
    };
    await command(mise, ['install', spec], dir, own);
    const folders = (await command(mise, ['bin-paths', spec], dir, own)).trim().split('\n');
    await linkPrograms(folders.filter(Boolean), dir);
  }
  if (!(await onPath(plan.program, binFolder(dir))))
    throw new Error(`${plan.tool} was installed, but it has no program named ${plan.program}`);
}

/** Why there is no card for a missing program. */
export const cannotInstall = (program: string) =>
  `${program} is missing on the runner's machine, and Crewfloor cannot install it without administrator rights. Install it there, then try again.`;
