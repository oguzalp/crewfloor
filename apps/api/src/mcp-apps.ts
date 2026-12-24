import { Router } from 'express';
import { and, desc, eq, isNotNull, ne, sql } from 'drizzle-orm';
import {
  MCP_APPS,
  MCP_OAUTH_PROVIDERS,
  mcpAppCreateSchema,
  mcpAppCredentialSchema,
  mcpAppIdSchema,
  mcpAppOptionsSchema,
  mcpAppProvider,
  mcpAppUrl,
  mcpServerSchema,
  mcpSignInRequestSchema,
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
  return { app: appOf(row), sealed: row.sealedSecret, keyId: row.keyId };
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

mcpAppRoutes.post('/mcp-servers/apps', async (req, res) => {
  const { app, client, token, options } = mcpAppCreateSchema.parse(req.body);
  const { label } = MCP_APPS[app];
  const provider = mcpAppProvider(app);
  const row = await db.transaction(async (tx) => {
    let credential;
    if (provider)
      credential = client
        ? { clientSecret: client.sealed, clientKeyId: client.keyId }
        : MCP_OAUTH_PROVIDERS[provider].accountWide && (await sharedClient(tx, provider));
    else credential = token && { sealedSecret: token.sealed, keyId: token.keyId };
    if (!credential)
      throw new Error(`${label} needs ${provider ? 'an OAuth client ID and secret' : 'a token'}`);
    const taken = new Set(
      (await tx.select({ name: s.mcpServers.name }).from(s.mcpServers)).map((x) => x.name),
    );
    let name: string = app;
    for (let n = 2; taken.has(name); n++) name = `${app}-${n}`;
    const [created] = await tx
      .insert(s.mcpServers)
      .values({
        name,
        app,
        transport: 'http',
        url: mcpAppUrl(app, options, false),
        source: 'app',
        appOptions: app === 'salesforce' ? options : {},
        ...credential,
      })
      .returning();
    // An app with a token is ready at once; the others are checked after their sign-in.
    if (!provider) await queueCheck(tx, created);
    return created;
  });
  res.status(201).json({ id: row.id, name: row.name });
});

/** A new OAuth client (used by the next sign-in) or a new token. */
mcpAppRoutes.put('/mcp-servers/:id/credential', async (req, res) => {
  const serverId = id(req.params.id);
  const { sealed, keyId } = mcpAppCredentialSchema.parse(req.body);
  await db.transaction(async (tx) => {
    const oauth = mcpAppProvider(appOf(await getServer(tx, serverId))) !== null;
    const [row] = await tx
      .update(s.mcpServers)
      .set({
        ...(oauth
          ? { clientSecret: sealed, clientKeyId: keyId }
          : { sealedSecret: sealed, keyId, health: 'unknown', lastError: null }),
        updatedAt: sql`now()`,
      })
      .where(eq(s.mcpServers.id, serverId))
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
      mcp: {
        app,
        allowChanges,
        client: { sealed: row.clientSecret, keyId: row.clientKeyId },
        options: mcpAppOptionsSchema.parse(row.appOptions),
      },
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
    .select({ app: s.mcpServers.app, account: s.mcpServers.accountLabel })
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
  if (shared) return;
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
