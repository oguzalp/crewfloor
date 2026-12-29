import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import {
  connectionSchema,
  githubAppConvertCommandSchema,
  githubAppConvertResultSchema,
  githubAppFormAction,
  githubAppManifest,
  githubAppSetupRequestSchema,
  githubAppSetupStateSchema,
  redact,
  type GithubAppSetupState,
} from '@crewfloor/shared';
import { config } from './config.js';
import { db } from './db.js';
import * as s from './schema.js';

/** #8c: "Create GitHub App" (manifest flow). One setup at a time, kept in `settings`. */
/** Has its own route, which leaves the one-time state out; `/state` skips it. */
export const GITHUB_APP_SETUP_KEY = 'githubAppSetup';
const STATE_TTL_MS = 60 * 60 * 1000;

async function readSetup(): Promise<GithubAppSetupState | null> {
  const [row] = await db.select().from(s.settings).where(eq(s.settings.key, GITHUB_APP_SETUP_KEY));
  const parsed = githubAppSetupStateSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : null;
}
const writeSetup = (value: GithubAppSetupState) =>
  db
    .insert(s.settings)
    .values({ key: GITHUB_APP_SETUP_KEY, value })
    .onConflictDoUpdate({ target: s.settings.key, set: { value } });
const sameState = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** What the browser may see: everything but the one-time state. */
const view = ({ state: _state, ...rest }: GithubAppSetupState) => rest;

export const githubAppSetupRoutes = Router();

// Admin only (roles.ts). Returns the form the browser posts to GitHub; the state is single-use.
githubAppSetupRoutes.post('/github-app/setup', async (req, res) => {
  const request = githubAppSetupRequestSchema.parse(req.body);
  const state = randomBytes(24).toString('base64url');
  await writeSetup(
    githubAppSetupStateSchema.parse({
      status: 'started',
      state,
      name: request.name,
      at: new Date().toISOString(),
    }),
  );
  res.json({
    action: githubAppFormAction(request.org, state),
    manifest: JSON.stringify(githubAppManifest(request, config.origin)),
  });
});

githubAppSetupRoutes.get('/github-app/setup', async (_req, res) => {
  const setup = await readSetup();
  res.json(setup ? view(setup) : null);
});

/**
 * GitHub sends the browser here with the one-time `code`. The session cookie is SameSite=strict, so
 * it does not come along from github.com: the single-use `state`, issued to an admin in the last
 * hour, is the credential. The code goes to the default runner, which alone sees the private key.
 */
export const githubAppCallbackRoutes = Router();
githubAppCallbackRoutes.get('/github-app/callback', async (req, res) => {
  const query = z.object({ code: z.string(), state: z.string() }).safeParse(req.query);
  const setup = await readSetup();
  const fresh = setup && Date.now() - Date.parse(setup.at) < STATE_TTL_MS;
  if (
    !query.success ||
    !setup ||
    setup.status !== 'started' ||
    !fresh ||
    !sameState(setup.state, query.data.state)
  )
    return res.redirect(303, `${config.origin}/settings/connections?githubApp=expired`);
  const payload = githubAppConvertCommandSchema.parse({ code: query.data.code });
  const [command] = await db
    .insert(s.commands)
    .values({ type: 'github-app.convert', payload })
    .returning({ id: s.commands.id });
  await writeSetup({ ...setup, state: '', status: 'converting', commandId: command.id });
  res.redirect(303, `${config.origin}/settings/connections?githubApp=created`);
});

/** Unique connection name: the App's name, then "(2)", "(3)"… if taken. */
export async function freeName(base: string) {
  const taken = new Set(
    (await db.select({ name: s.connections.name }).from(s.connections)).map((r) => r.name),
  );
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base} (${i})`;
    if (!taken.has(name)) return name;
  }
}

// The default runner answers its own command once; anything else is ignored.
githubAppSetupRoutes.post('/runner/github-app/:commandId', async (req, res) => {
  const commandId = z.guid().parse(req.params.commandId);
  const result = githubAppConvertResultSchema.parse(req.body);
  const setup = await readSetup();
  if (!setup || setup.status !== 'converting' || setup.commandId !== commandId)
    return res.json({ ok: false });
  if ('error' in result) {
    const error = redact(result.error).replace(/\s+/g, ' ').slice(0, 500);
    await writeSetup({ ...setup, status: 'failed', error });
    return res.json({ ok: true });
  }
  const [row] = await db
    .insert(s.connections)
    .values(
      connectionSchema.parse({
        name: await freeName(`GitHub App ${setup.name}`),
        kind: 'github_app',
        credentialSource: 'sealed',
        credentialRef: null,
        sealedSecret: result.sealed,
        keyId: result.keyId,
        secretHint: null,
        appId: result.appId,
      }),
    )
    .returning({ id: s.connections.id });
  await writeSetup({
    ...setup,
    status: 'done',
    connectionId: row.id,
    slug: result.slug,
    installUrl: `${result.htmlUrl.replace(/\/$/, '')}/installations/new`,
  });
  res.json({ ok: true });
});
