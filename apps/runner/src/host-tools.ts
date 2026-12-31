import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { loadExtensions, type ExtensionManifest } from '@crewfloor/shared';
import { runnerExtensions } from './extension-registry.js';

type Tool = {
  name: string;
  /** Answers whether it is ready: the program exits with 0. */
  check: [string, ...string[]];
  fix: string;
  optional?: string;
};

/** What agents use on a runner (#269), with the command that adds what is missing. */
export const hostTools = (extensions: Pick<ExtensionManifest, 'name' | 'tools'>[]): Tool[] => [
  { name: 'Git', check: ['git', '--version'], fix: 'https://git-scm.com/downloads' },
  {
    name: 'Git name and email',
    check: ['git', 'config', '--global', 'user.email'],
    fix: 'git config --global user.name "Your name" && git config --global user.email you@example.com',
  },
  { name: 'GitHub CLI', check: ['gh', '--version'], fix: 'https://cli.github.com' },
  {
    name: 'GitHub sign-in',
    check: ['gh', 'auth', 'status', '--hostname', 'github.com'],
    fix: 'gh auth login --hostname github.com --git-protocol https --web',
  },
  {
    name: 'Claude Code',
    check: ['claude', '--version'],
    fix: 'npm install -g @anthropic-ai/claude-code',
    optional: 'for plugins and your own Claude sign-in; agents with an API key run without it',
  },
  {
    name: 'Codex',
    check: ['codex', '--version'],
    fix: 'npm install -g @openai/codex',
    optional: 'for Codex agents',
  },
  ...extensions.flatMap((x) =>
    (x.tools ?? []).map((tool): Tool => ({
      name: tool.name,
      check: [tool.command, '--version'],
      fix: tool.install,
      optional: `for ${x.name}`,
    })),
  ),
];

const runs = ([command, ...args]: Tool['check']) =>
  spawnSync(command, args, { stdio: 'ignore', timeout: 20_000 }).status === 0;

/** The list the setup command ends with. `user` is set when it is not the person's own account. */
export function toolReport(tools: Tool[], user = '', ready = runs) {
  const checked = tools.map((tool) => ({ ...tool, ok: ready(tool.check) }));
  const missing = checked.filter((x) => !x.ok);
  const lines = checked.map(
    (x) => `  ${x.ok ? 'ready  ' : 'missing'}  ${x.name}${x.optional ? ` (${x.optional})` : ''}`,
  );
  if (missing.length) {
    lines.push('', 'To add what you need:');
    if (user) lines.push(`  First become the runner's user: sudo -iu ${user}`);
    lines.push(...missing.map((x) => `  ${x.name}: ${x.fix}`));
  }
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const manifests = loadExtensions(runnerExtensions).map((x) => x.manifest);
  console.log(toolReport(hostTools(manifests), process.argv[2]));
}
