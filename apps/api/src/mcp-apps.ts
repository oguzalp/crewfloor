import { Router } from 'express';
import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import {
  MCP_APPS,
  MCP_OAUTH_PROVIDERS,
  mcpAppCreateSchema,
  mcpAppCredentialSchema,
  mcpAppIdSchema,
  mcpAppOptionsSchema,
  mcpAppProvider,
  mcpAppServer,
  mcpAppUrl,
  mcpServerSchema,
  mcpSignInRequestSchema,
  salesforceLogin,
  sealedValueSchema,
  type McpAppId,
  type McpOauthProvider,
  type McpSignIn,
} from '@crewfloor/shared';
import { db, type Tx } from './db.js';
import * as s from './schema.js';
import { getServer, id } from './mcp-routes.js';
import { startSignIn } from './oauth.js';

/** #174: apps from the list. The API stores and passes on ciphertext; only the runner opens it. */
export const mcpAppRoutes = Router();

type ServerRow = typeof s.mcpServers.$inferSelect;
const appOf = (row: ServerRow): McpAppId => {
  if (!row.app) throw new Error('This MCP server is not an app from the list');
  return mcpAppIdSchema.parse(row.app);
};

/** What a run or a check needs to reach the app; undefined for a server that is not one. */
function signInOf(row: ServerRow): McpSignIn | undefined {
  if (!row.app) return undefined;
  if (!row.sealedSecret) throw new Error(`${MCP_APPS[appOf(row)].label} is not connected yet`);
  return { app: appOf(row), sealed: row.sealedSecret, keyId: row.keyId, server: serverOf(row) };
}

const serverOf = (row: ServerRow, allowChanges = row.allowChanges) =>
  mcpAppServer(appOf(row), mcpAppOptionsSchema.parse(row.appOptions), allowChanges);

/**
 * The entries one sign-in is for: the servers of one Salesforce org that were added with the same
 * client. Salesforce ends a person's oldest sign-in to a client when there are too many, so they
 * share one. Every other app signs in alone.
 */
export async function sameSignIn(tx: Tx | typeof db, row: ServerRow) {
  if (row.app !== 'salesforce' || !row.clientSecret) return [row];
  const org = (x: ServerRow) => salesforceLogin(mcpAppOptionsSchema.parse(x.appOptions));
  const rows = await tx
    .select()
    .from(s.mcpServers)
    .where(eq(s.mcpServers.app, 'salesforce'))
    .orderBy(asc(s.mcpServers.createdAt), asc(s.mcpServers.name));
  return rows.filter((x) => x.clientSecret === row.clientSecret && org(x) === org(row));
}

/** What the runner needs for a sign-in, with the app's own OAuth client sealed to it. */
export async function signInCommand(tx: Tx | typeof db, row: ServerRow, allowChanges: boolean) {
  const servers = (await sameSignIn(tx, row)).map((x) =>
    serverOf(x, x.id === row.id ? allowChanges : x.allowChanges),
  );
  return {
    app: appOf(row),
    allowChanges,
    client: sealedValueSchema.parse({ sealed: row.clientSecret, keyId: row.clientKeyId }),
    options: mcpAppOptionsSchema.parse(row.appOptions),
    servers: servers.filter((x) => x !== null),
  };
}

export async function queueCheck(tx: Tx | typeof db, row: ServerRow) {
  // A migrated placeholder has nothing to run: the parse names what is missing.
  const server = mcpServerSchema.parse(row);
  await tx.insert(s.commands).values({
    type: 'check-mcp',
    payload: { id: row.id, server, signIn: signInOf(row) },
  });
}

const PROVIDER_APPS = (provider: McpOauthProvider) =>
  mcpAppIdSchema.options.filter((app) => mcpAppProvider(app) === provider);

/** The OAuth client another app of the provider uses, so it is pasted once per provider. */
async function sharedClient(tx: Tx, provider: McpOauthProvider) {
  const rows = await tx
    .select()
    .from(s.mcpServers)
    .where(isNotNull(s.mcpServers.clientSecret))
    .orderBy(desc(s.mcpServers.createdAt));
  const row = rows.find((x) => (PROVIDER_APPS(provider) as string[]).includes(x.app ?? ''));
  return row && { clientSecret: row.clientSecret, clientKeyId: row.clientKeyId };
}

/** `salesforce` for the first server that works on records, else a name that tells them apart. */
function appName(app: McpAppId, server: string | null, taken: Set<string>) {
  const short = server?.split('/')[1].toLowerCase().replace(/_{2,}/g, '_').slice(0, 40);
  const plain = !short || (short.startsWith('sobject-') && !taken.has(app));
  const base = plain ? app : `${app}-${short}`;
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
  taken.add(name);
  return name;
}

mcpAppRoutes.post('/mcp-servers/apps', async (req, res) => {
  const { app, client, token, servers, sameOrgAs, ...input } = mcpAppCreateSchema.parse(req.body);
  const { label } = MCP_APPS[app];
  const provider = mcpAppProvider(app);
  if (app !== 'salesforce' && (servers.length || sameOrgAs))
    throw new Error(`${label} has one server`);
  const rows = await db.transaction(async (tx) => {
    const org = sameOrgAs ? await getServer(tx, sameOrgAs) : null;
    if (org && org.app !== app) throw new Error(`${org.name} is not a ${label} app`);
    let credential;
    if (org) credential = { clientSecret: org.clientSecret, clientKeyId: org.clientKeyId };
    else if (provider)
      credential = client
        ? { clientSecret: client.sealed, clientKeyId: client.keyId }
        : MCP_OAUTH_PROVIDERS[provider].accountWide && (await sharedClient(tx, provider));
    else credential = token && { sealedSecret: token.sealed, keyId: token.keyId };
    if (!credential)
      throw new Error(`${label} needs ${provider ? 'an OAuth client ID and secret' : 'a token'}`);
    const options = org
      ? { ...mcpAppOptionsSchema.parse(org.appOptions), server: input.options.server }
      : input.options;
    const wanted = servers.length ? [...new Set(servers)] : [options.server];
    if (org) {
      const present = (await sameSignIn(tx, org)).map((x) => serverOf(x));
      const twice = wanted.find((x) => present.includes(mcpAppServer(app, { server: x }, false)));
      if (twice) throw new Error(`${twice} of this org was already added`);
    }
    const taken = new Set(
      (await tx.select({ name: s.mcpServers.name }).from(s.mcpServers)).map((x) => x.name),
    );
    const created = await tx
      .insert(s.mcpServers)
      .values(
        wanted.map((server) => ({
          name: appName(app, server, taken),
          app,
          transport: 'http',
          url: mcpAppUrl(app, { ...options, server }, false),
          source: 'app',
          appOptions: app === 'salesforce' ? { ...options, server } : {},
          ...credential,
        })),
      )
      .returning();
    // An app with a token is ready at once; the others are checked after their sign-in.
    if (!provider) await queueCheck(tx, created[0]);
    return created;
  });
  // One sign-in, started for the first, connects them all.
  res.status(201).json({ id: rows[0].id, name: rows[0].name });
});

/** A new OAuth client (used by the next sign-in) or a new token. */
mcpAppRoutes.put('/mcp-servers/:id/credential', async (req, res) => {
  const serverId = id(req.params.id);
  const { sealed, keyId } = mcpAppCredentialSchema.parse(req.body);
  await db.transaction(async (tx) => {
    const current = await getServer(tx, serverId);
    const oauth = mcpAppProvider(appOf(current)) !== null;
    const ids = (await sameSignIn(tx, current)).map((x) => x.id);
    const [row] = await tx
      .update(s.mcpServers)
      .set({
        ...(oauth
          ? { clientSecret: sealed, clientKeyId: keyId }
          : { sealedSecret: sealed, keyId, health: 'unknown', lastError: null }),
        updatedAt: sql`now()`,
      })
      .where(inArray(s.mcpServers.id, ids))
      .returning();
    if (!oauth) await queueCheck(tx, row);
  });
  res.json({ ok: true });
});

mcpAppRoutes.post('/mcp-servers/:id/sign-in', async (req, res) => {
  const { allowChanges } = mcpSignInRequestSchema.parse(req.body ?? {});
  const row = await getServer(db, id(req.params.id));
  const app = appOf(row);
  const provider = mcpAppProvider(app);
  if (!provider || !row.clientSecret || !row.clientKeyId)
    throw new Error(`${MCP_APPS[app].label} has no OAuth client to sign in with`);
  const attemptId = await startSignIn(
    provider,
    { mcpServerId: row.id, allowChanges },
    {
      mcp: await signInCommand(db, row, allowChanges),
    },
  );
  res.status(202).json({ id: attemptId });
});

/**
 * Ends a removed app's authorization. Google ends every token of the account and client with one,
 * so it is left alone while another app is signed in to the same account.
 */
export async function revokeRemoved(tx: Tx, row: ServerRow) {
  if (!row.oauthGrant) return;
  const provider = mcpAppProvider(appOf(row))!;
  const others = await tx
    .select({
      app: s.mcpServers.app,
      account: s.mcpServers.accountLabel,
      grant: s.mcpServers.oauthGrant,
    })
    .from(s.mcpServers)
    .where(and(ne(s.mcpServers.id, row.id), isNotNull(s.mcpServers.oauthGrant)));
  const shared =
    MCP_OAUTH_PROVIDERS[provider].accountWide &&
    others.some(
      (x) =>
        (PROVIDER_APPS(provider) as string[]).includes(x.app ?? '') &&
        // An unknown account may be the same one.
        (!x.account || !row.accountLabel || x.account === row.accountLabel),
    );
  if (shared || others.some((x) => x.grant === row.oauthGrant)) return;
  await tx.insert(s.commands).values({
    type: 'oauth.revoke',
    payload: {
      connection: {
        name: row.name,
        kind: 'mcp_app',
        credentialRef: null,
        sealed: row.sealedSecret,
        keyId: row.keyId,
        credentialSource: 'oauth',
      },
    },
  });
}
