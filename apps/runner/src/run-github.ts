import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { CredentialCarrier } from '@crewfloor/shared';
import {
  appKey,
  call,
  mintInstallationToken,
  revokeInstallationToken,
  type AppPermissions,
} from './github-app.js';
import { parseReply } from './tracker-http.js';

/** #8b: what an agent in a run may do in its one repository. */
export const RUN_PERMISSIONS: AppPermissions = {
  contents: 'write',
  pull_requests: 'write',
  issues: 'write',
  checks: 'read',
  metadata: 'read',
};
/** Installation tokens live 1 h; long runs get a new one in the token file every 50 min. */
export const REFRESH_MS = 50 * 60 * 1000;
/** Host variables a run on an App must not inherit: they would push as the host's account. */
const HOST_TOKENS = ['GITHUB_TOKEN', 'GH_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'];

const appSchema = z.object({ slug: z.string() }).passthrough();
const userSchema = z.object({ id: z.number() }).passthrough();

/**
 * The App's bot as a Git identity, `<slug>[bot]` and its noreply address. The user lookup goes with
 * the installation `token`: the App JWT only works on `/app` endpoints.
 */
export async function appIdentity(
  carrier: CredentialCarrier,
  token: string,
  request: typeof fetch = fetch,
) {
  const { jwt } = appKey(carrier);
  const { slug } = parseReply('GitHub', appSchema, await call(request, 'GET', '/app', jwt), 'app');
  const login = `${slug}[bot]`;
  const user = parseReply(
    'GitHub',
    userSchema,
    await call(request, 'GET', `/users/${encodeURIComponent(login)}`, token),
    'bot user',
  );
  return { name: login, email: `${user.id}+${login}@users.noreply.github.com` };
}

/** What Git needs to use a run's token on one host. */
export type GitHost = {
  /** `https://host[:port]`, without a path. */
  origin: string;
  /** The https address ssh remotes are rewritten to, with a trailing slash. */
  root: string;
  /** The ssh prefixes that are rewritten. */
  ssh: string[];
  username: string;
};
export const GITHUB: GitHost = {
  origin: 'https://github.com',
  root: 'https://github.com/',
  ssh: ['git@github.com:', 'ssh://git@github.com/'],
  username: 'x-access-token',
};

/**
 * Git config for the child through `GIT_CONFIG_COUNT/KEY/VALUE`, after any the host already set:
 * the code host's credentials come only from the helper (an empty value drops the host's helpers),
 * and its ssh remotes go over https, so they use the run's token too.
 */
export function gitConfigEnv(
  helper: string,
  host: NodeJS.ProcessEnv = process.env,
  git: GitHost = GITHUB,
) {
  const start = Number.parseInt(host.GIT_CONFIG_COUNT ?? '0', 10) || 0;
  const pairs: [string, string][] = [
    [`credential.${git.origin}.helper`, ''],
    [`credential.${git.origin}.helper`, helper],
    ...git.ssh.map((prefix): [string, string] => [`url.${git.root}.insteadOf`, prefix]),
  ];
  const env: Record<string, string> = { GIT_CONFIG_COUNT: String(start + pairs.length) };
  pairs.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${start + i}`] = key;
    env[`GIT_CONFIG_VALUE_${start + i}`] = value;
  });
  return env;
}

const helperScript = (tokenFile: string, username: string) =>
  [
    '#!/bin/sh',
    '# Crewfloor run credential helper (#8b): answers `get` with the run token.',
    '[ "$1" = get ] || exit 0',
    `echo username=${username}`,
    `printf 'password=%s\\n' "$(cat '${tokenFile.replace(/'/g, `'\\''`)}')"`,
    '',
  ].join('\n');

/** A fresh private folder with the token file and the helper that reads it each time Git asks. */
export async function tokenFolder(username: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crewfloor-gh-'));
  const tokenFile = path.join(dir, 'token');
  const helper = path.join(dir, 'credential-helper');
  await fs.writeFile(helper, helperScript(tokenFile, username), { mode: 0o700 });
  return {
    tokenFile,
    helper,
    // Renamed into place, so Git never reads half a token.
    write: async (token: string) => {
      await fs.writeFile(`${tokenFile}.new`, token, { mode: 0o600 });
      await fs.rename(`${tokenFile}.new`, tokenFile);
    },
    remove: () => fs.rm(dir, { recursive: true, force: true }),
  };
}

export type RunGithub = {
  /** Variables to set (a string) or remove (null) in the agent's environment. */
  env: Record<string, string | null>;
  close: () => Promise<void>;
};

/**
 * #8b: a run whose project picked a GitHub App gets its own token for its one repository, as
 * `GH_TOKEN` / `GITHUB_TOKEN` and through a Git credential helper reading a 0600 file, and commits
 * as the App's bot. `close()` revokes every token the run got and deletes the folder.
 */
export async function startRunGithub(
  carrier: CredentialCarrier,
  repo: string,
  request: typeof fetch = fetch,
  refreshMs = REFRESH_MS,
): Promise<RunGithub> {
  const tokens: string[] = [];
  let closed = false;
  const mint = async () => {
    const { token } = await mintInstallationToken(carrier, repo, RUN_PERMISSIONS, request);
    tokens.push(token);
    // A refresh that lands after the run ended: revoke it at once, write nothing.
    if (closed) {
      await revokeInstallationToken(token, request);
      throw new Error('Run ended');
    }
    return token;
  };
  const folder = await tokenFolder(GITHUB.username);
  let timer: NodeJS.Timeout | undefined;
  const close = async () => {
    closed = true;
    if (timer) clearInterval(timer);
    timer = undefined;
    await Promise.allSettled(tokens.map((t) => revokeInstallationToken(t, request)));
    await folder.remove();
  };
  try {
    const token = await mint();
    await folder.write(token);
    const bot = await appIdentity(carrier, token, request);
    // A failed refresh keeps the old token in the file; git fails once it expires.
    timer = setInterval(
      () =>
        void mint()
          .then(folder.write)
          .catch(() => undefined),
      refreshMs,
    );
    timer.unref();
    const env: Record<string, string | null> = Object.fromEntries(
      HOST_TOKENS.map((k) => [k, null]),
    );
    Object.assign(env, gitConfigEnv(folder.helper), {
      GH_TOKEN: token,
      GITHUB_TOKEN: token,
      GIT_AUTHOR_NAME: bot.name,
      GIT_AUTHOR_EMAIL: bot.email,
      GIT_COMMITTER_NAME: bot.name,
      GIT_COMMITTER_EMAIL: bot.email,
    });
    return { env, close };
  } catch (e) {
    await close();
    throw e;
  }
}
