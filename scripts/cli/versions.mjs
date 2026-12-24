import { CliError, read } from './system.mjs';

const RELEASE = /^v?(\d+)\.(\d+)\.(\d+)$/;

/** `1.2.3` and `v1.2.3` both name the tag `v1.2.3`. */
export function releaseTag(version) {
  const m = RELEASE.exec(version ?? '');
  if (!m) throw new CliError(`"${version}" is not a release version, for example 1.2.0.`);
  return `v${m.slice(1).join('.')}`;
}

export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => RELEASE.exec(v).slice(1).map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** The newest release among `git ls-remote --tags` lines; pre-releases are ignored. */
export function newestTag(output) {
  const tags = output
    .split('\n')
    .map((line) => line.split('refs/tags/')[1]?.trim())
    .filter((tag) => tag && RELEASE.test(tag));
  return tags.sort(compareVersions).at(-1) ?? null;
}

export function latestRelease(root) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  const out = read('git', ['ls-remote', '--tags', '--refs', 'origin'], { cwd: root, env });
  if (out === null)
    throw new CliError('Could not reach GitHub to look for releases. Check your connection.');
  const tag = newestTag(out);
  if (!tag) throw new CliError('No release was found.');
  return tag;
}
