import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  MCP_APPS,
  MCP_OAUTH_PROVIDERS,
  mcpAppIdSchema,
  mcpAppOptionsSchema,
  mcpAppProvider,
  mcpAppScopes,
  mcpAppServer,
  mcpAppTokenSchema,
  mcpAppUrl,
  mcpClientSchema,
  oauthAuthorizeUrl,
  oauthProviderSchema,
  salesforceLogin,
  salesforceServerSchema,
  sealSecret,
  signInLabel,
  signInProviderSchema,
  type CredentialCarrier,
  type McpAppId,
  type McpAppOptions,
  type McpSignIn,
  type OauthExchangeCommand,
  type OauthExchangeResult,
  type OauthStartCommand,
  type OauthStartResult,
  type OauthTokens,
  type SignInProvider,
} from '@crewfloor/shared';
import { openCarrier, resolveSecret, runnerConfig } from './config.js';
import { runnerKey } from './runner-key.js';
import { clientOf, oauthBase, type TokenReply } from './oauth-client.js';
import { providers } from './oauth-providers.js';

const ATTEMPT_TTL_MS = 15 * 60_000;
/** A token this close to its end is refreshed before it is used. */
const MARGIN_MS = 5 * 60_000;

const storedSchema = z.object({
  provider: signInProviderSchema,
  grantId: z.guid(),
  accessToken: z.string(),
  refreshToken: z.string().nullable(),
  // Milliseconds; null = the provider gave no expiry.
  expiresAt: z.number().nullable(),
  scopes: z.string(),
  // #77: the GitLab instance that gave the tokens; they never go to another one.
  baseUrl: z.string().nullable().default(null),
  // #174: the MCP app the tokens are for, and the OAuth client that refreshes them.
  mcp: z
    .object({
      app: mcpAppIdSchema,
      client: z.object({ id: z.string(), secret: z.string().nullable() }),
      options: mcpAppOptionsSchema.prefault({}),
      allowChanges: z.boolean().default(false),
      // The other servers of the org this sign-in is for; a run names the one it wants.
      servers: z.array(salesforceServerSchema).default([]),
    })
    .nullable()
    .default(null),
});
type Stored = z.infer<typeof storedSchema>;

const dir = () => path.join(runnerConfig.state, 'oauth');
async function writePrivate(name: string, content: string) {
  await fs.mkdir(dir(), { recursive: true, mode: 0o700 });
  await fs.writeFile(path.join(dir(), name), content, { mode: 0o600 });
}
const read = (name: string) => fs.readFile(path.join(dir(), name), 'utf8').catch(() => null);
const drop = (name: string) => fs.rm(path.join(dir(), name), { force: true });
const failure = (e: unknown) => ({
  error: (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 500),
});

/** The providers whose OAuth app is set up on this host; reported in every heartbeat. */
export const configuredOauth = () =>
  oauthProviderSchema.options.filter((provider) => clientOf(provider) !== null);

/** An MCP app's sealed value as a carrier; `kind` picks the words of its errors. */
const mcpCarrier = (name: string, value: { sealed: string; keyId: string | null }) =>
  ({ name, kind: 'mcp_app', credentialRef: null, ...value }) satisfies CredentialCarrier;

/** The OAuth client a sign-in uses: pasted for an MCP app (#174), else the one in `.env`. */
function signInClient({ provider, mcp }: Pick<OauthStartCommand, 'provider' | 'mcp'>) {
  const label = signInLabel(provider);
  if (!mcp) {
    const client = clientOf(provider);
    if (!client) throw new Error(`No ${label} OAuth app on this host`);
    return client;
  }
  const opened = openCarrier(mcpCarrier(`${label} client`, mcp.client));
  const { provider: owner, id, secret } = mcpClientSchema.parse(JSON.parse(opened));
  if (owner !== provider) throw new Error(`This OAuth client is not for ${label}`);
  return { id, secret };
}

/** The server that signs people in, where a provider has more than one. */
const signInBase = (
  provider: SignInProvider,
  mcp: { options: McpAppOptions } | null | undefined,
) => (provider === 'salesforce' && mcp ? salesforceLogin(mcp.options) : oauthBase(provider));

/** #9: the sign-in's authorize URL. Its PKCE verifier stays in a private file on this host. */
export async function startOauth(command: OauthStartCommand): Promise<OauthStartResult> {
  try {
    const { provider, attemptId, mcp } = command;
    const client = signInClient(command);
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    await writePrivate(`attempt-${attemptId}`, JSON.stringify({ verifier, at: Date.now() }));
    const url = new URL(oauthAuthorizeUrl(provider, signInBase(provider, mcp)));
    const { pkce, authorizeParams } = providers[provider];
    const query = new URLSearchParams({
      client_id: client.id,
      redirect_uri: command.redirectUri,
      response_type: 'code',
      state,
      ...(pkce && {
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      }),
      ...authorizeParams,
      ...(mcp && {
        scope: [
          ...MCP_OAUTH_PROVIDERS[mcpAppProvider(mcp.app)!].scopes,
          ...mcpAppScopes(mcp.app, mcp.allowChanges),
        ].join(' '),
      }),
    });
    // Asana documents %20 between scopes, not the `+` of a form.
    url.search = query.toString().replaceAll('+', '%20');
    return { authorizeUrl: url.toString(), state, baseUrl: signInBase(provider, mcp) };
  } catch (e) {
    return failure(e);
  }
}

const stored = (
  provider: SignInProvider,
  grantId: string,
  reply: TokenReply,
  mcp: Stored['mcp'],
  before?: Stored,
): Stored => ({
  provider,
  grantId,
  accessToken: reply.accessToken,
  // A provider that does not rotate sends no new refresh token: the old one stays good.
  refreshToken: reply.refreshToken ?? before?.refreshToken ?? null,
  expiresAt: reply.expiresIn === null ? null : Date.now() + reply.expiresIn * 1000,
  scopes: reply.scopes ?? before?.scopes ?? '',
  baseUrl: signInBase(provider, mcp),
  mcp,
});
async function seal(tokens: Stored): Promise<OauthTokens> {
  const { keyId, publicKey } = runnerKey();
  return {
    grantId: tokens.grantId,
    sealed: await sealSecret(JSON.stringify(tokens), { keyId, publicKey }),
    keyId,
    expiresAt: tokens.expiresAt === null ? null : new Date(tokens.expiresAt).toISOString(),
    scopes: tokens.scopes,
  };
}

/** Google lets people untick single permissions; without them the app's tools fail one by one. */
function assertGranted(provider: SignInProvider, wanted: string[], { scopes }: TokenReply) {
  const granted = scopes?.split(' ') ?? wanted;
  if (wanted.some((scope) => !granted.includes(scope)))
    throw new Error(
      `${signInLabel(provider)} did not give every permission: connect again and tick all of them`,
    );
}

/** Slack adds a sign-in's permissions to those it gave the app before, so asking for less is not enough. */
function assertReadOnly(app: McpAppId, { scopes }: TokenReply) {
  const read = mcpAppScopes(app, false);
  const change = mcpAppScopes(app, true).filter((scope) => !read.includes(scope));
  if (scopes?.split(' ').some((scope) => change.includes(scope)))
    throw new Error(
      `${MCP_APPS[app].label} still lets this app make changes: remove the app in ${MCP_APPS[app].label}, then connect again`,
    );
}

/** #9: turns the callback's one-time code into sealed tokens and the account they belong to. */
export async function exchangeOauth(
  command: OauthExchangeCommand,
  request: typeof fetch = fetch,
): Promise<OauthExchangeResult> {
  const file = `attempt-${command.attemptId}`;
  try {
    const attempt = JSON.parse((await read(file)) ?? 'null') as {
      verifier: string;
      at: number;
    } | null;
    await drop(file);
    if (!attempt || Date.now() - attempt.at > ATTEMPT_TTL_MS)
      throw new Error('This sign-in expired or was already used; connect again');
    const adapter = providers[command.provider];
    const client = signInClient(command);
    const reply = await adapter.token(
      {
        grant_type: 'authorization_code',
        code: command.code,
        redirect_uri: command.redirectUri,
        ...(adapter.pkce && { code_verifier: attempt.verifier }),
      },
      request,
      client,
      signInBase(command.provider, command.mcp),
    );
    const { mcp } = command;
    if (mcp) {
      assertGranted(command.provider, mcpAppScopes(mcp.app, mcp.allowChanges), reply);
      if (!mcp.allowChanges) assertReadOnly(mcp.app, reply);
    }
    const tokens = stored(command.provider, randomUUID(), reply, mcp ? { ...mcp, client } : null);
    const accountLabel = await adapter.account(reply, request);
    return { ...(await seal(tokens)), accountLabel, baseUrl: tokens.baseUrl };
  } catch (e) {
    return failure(e);
  }
}

/** Posts refreshed tokens to the API; set once by the runner's main loop. */
let save: (tokens: OauthTokens) => Promise<unknown> = async () => undefined;
export const saveOauthTokensWith = (fn: typeof save) => {
  save = fn;
};

// Commands carry the tokens as they were when queued, so the newest per grant is kept here.
const newest = new Map<string, Stored>();
// #77: runs that hold a grant's token in a file; every refresh writes the new one there.
const followers = new Map<string, Set<(accessToken: string) => Promise<unknown>>>();
const refreshing = new Map<string, Promise<Stored>>();
const later = (a: Stored, b: Stored | null | undefined) =>
  b && (b.expiresAt ?? 0) > (a.expiresAt ?? 0) ? b : a;
/** Tests only: forgets the tokens held in memory, as a restart does. */
export const forgetOauthTokens = () => newest.clear();

/** Kept on disk until the API has them: a lost rotated refresh token would end the connection. */
async function persist(tokens: OauthTokens) {
  const file = `grant-${tokens.grantId}`;
  await writePrivate(file, JSON.stringify(tokens));
  await save(tokens).then(
    () => drop(file),
    () => undefined,
  );
}

async function latest(carrier: CredentialCarrier): Promise<Stored> {
  const queued = storedSchema.parse(JSON.parse(openCarrier(carrier)));
  await refreshing.get(queued.grantId)?.catch(() => undefined);
  const file = await read(`grant-${queued.grantId}`);
  let tokens = later(queued, newest.get(queued.grantId));
  if (file) {
    const unsaved = JSON.parse(file) as OauthTokens;
    const opened = openCarrier({ ...carrier, sealed: unsaved.sealed, keyId: unsaved.keyId });
    tokens = later(tokens, storedSchema.parse(JSON.parse(opened)));
    await persist(await seal(tokens));
  }
  tokens = later(tokens, newest.get(queued.grantId));
  newest.set(queued.grantId, tokens);
  return tokens;
}

const reconnectAt = (tokens: Stored) =>
  tokens.mcp ? 'reconnect it on Apps (MCP)' : 'reconnect it in Settings › Connections';

/** Tokens and the client secret go only to the instance they belong to. */
function assertSameBase({ provider, baseUrl, mcp }: Stored, name: string) {
  if (baseUrl !== signInBase(provider, mcp))
    throw new Error(
      `Connection "${name}" is for ${baseUrl}, not GITLAB_OAUTH_BASE_URL: reconnect it in Settings › Connections`,
    );
}

async function refresh(tokens: Stored, name: string, request: typeof fetch): Promise<Stored> {
  if (!tokens.refreshToken) throw new Error(`Connection "${name}" expired: ${reconnectAt(tokens)}`);
  assertSameBase(tokens, name);
  const reply = await providers[tokens.provider].token(
    { grant_type: 'refresh_token', refresh_token: tokens.refreshToken },
    request,
    tokens.mcp?.client,
    tokens.baseUrl,
  );
  const next = stored(tokens.provider, tokens.grantId, reply, tokens.mcp, tokens);
  newest.set(next.grantId, next);
  await Promise.allSettled(
    [...(followers.get(next.grantId) ?? [])].map((f) => f(next.accessToken)),
  );
  await persist(await seal(next));
  return next;
}

/** One refresh at a time per grant: a rotated refresh token works only once. */
function refreshOnce(tokens: Stored, name: string, request: typeof fetch) {
  const running = refreshing.get(tokens.grantId);
  if (running) return running;
  const started = refresh(tokens, name, request).finally(() => refreshing.delete(tokens.grantId));
  refreshing.set(tokens.grantId, started);
  return started;
}

/**
 * The secret a tracker call sends: the pasted or host key, or for an OAuth connection its access
 * token in the form the tracker's adapter expects, refreshed first when it is about to expire.
 */
export async function connectionSecret(
  carrier: CredentialCarrier,
  request: typeof fetch = fetch,
): Promise<string> {
  if (carrier.credentialSource !== 'oauth') return resolveSecret(carrier);
  const tokens = await freshTokens(carrier, () => MARGIN_MS, request);
  return providers[tokens.provider].secret(tokens.accessToken);
}

/**
 * #174: what an MCP app's requests need: its address and a token. A signed-in app's access token is
 * refreshed when it is about to expire, or when the app just refused it (`refused`). A value sealed
 * for another app is not used.
 */
export async function mcpAppAccess(
  name: string,
  signIn: McpSignIn,
  request: typeof fetch = fetch,
  refused?: string,
): Promise<{ url: string; token: string }> {
  const carrier = mcpCarrier(name, { sealed: signIn.sealed, keyId: signIn.keyId });
  const wrongApp = new Error(`The sign-in of "${name}" belongs to another app`);
  if (mcpAppProvider(signIn.app) === null) {
    const { app, token } = mcpAppTokenSchema.parse(JSON.parse(openCarrier(carrier)));
    if (app !== signIn.app) throw wrongApp;
    return { url: MCP_APPS[app].url, token };
  }
  let tokens = await freshTokens(carrier, () => MARGIN_MS, request);
  // Another request may have refreshed it meanwhile.
  if (tokens.accessToken === refused) tokens = await refreshOnce(tokens, name, request);
  if (tokens.mcp?.app !== signIn.app) throw wrongApp;
  const { app, options, allowChanges, servers } = tokens.mcp;
  const own = mcpAppServer(app, options, allowChanges);
  const server = signIn.server ?? own;
  if (server !== own && !servers.includes(server!))
    throw new Error(`"${name}" was added after its sign-in: connect it on Apps (MCP)`);
  return {
    url: mcpAppUrl(app, { ...options, server }, allowChanges),
    token: tokens.accessToken,
  };
}

async function freshTokens(
  carrier: CredentialCarrier,
  margin: (tokens: Stored) => number,
  request: typeof fetch,
) {
  let tokens = await latest(carrier);
  const now = Date.now();
  if (tokens.expiresAt !== null && tokens.expiresAt - margin(tokens) < now)
    try {
      tokens = await refreshOnce(tokens, carrier.name, request);
    } catch (e) {
      // Still valid for a moment: use it, the next call tries again.
      if (tokens.expiresAt === null || tokens.expiresAt <= now) throw e;
    }
  return tokens;
}

/** A run's API token should last a while, so it starts with a fresh one when it can. */
const RUN_MARGIN_MS = 90 * 60_000;
/**
 * #77: a run's hold on an OAuth connection: `write` gets the access token now and again after
 * every refresh, whoever asked for it. GitLab ends the old token on a refresh, so while another run
 * uses the grant the token is refreshed only when it is about to expire.
 */
export async function followAccessToken(
  carrier: CredentialCarrier,
  write: (accessToken: string) => Promise<unknown>,
  request: typeof fetch = fetch,
  checkMs = 60_000,
) {
  const inUse = (tokens: Stored) =>
    followers.get(tokens.grantId)?.size ? MARGIN_MS : RUN_MARGIN_MS;
  const { grantId, accessToken } = await freshTokens(carrier, inUse, request);
  const group = followers.get(grantId) ?? new Set();
  followers.set(grantId, group.add(write));
  const stop = () => {
    clearInterval(timer);
    group.delete(write);
    if (!group.size && followers.get(grantId) === group) followers.delete(grantId);
  };
  // A failed refresh is tried again a minute later; the file keeps the old token until then.
  const timer = setInterval(
    () => void connectionSecret(carrier, request).catch(() => undefined),
    checkMs,
  );
  timer.unref();
  try {
    // Another run may have refreshed since: the newest token is the one that works.
    const current = newest.get(grantId)?.accessToken ?? accessToken;
    await write(current);
    return { accessToken: current, stop };
  } catch (e) {
    stop();
    throw e;
  }
}

/** Ends the authorization at the provider when its connection is removed. */
export async function revokeOauth(carrier: CredentialCarrier, request: typeof fetch = fetch) {
  const tokens = await latest(carrier);
  newest.delete(tokens.grantId);
  await drop(`grant-${tokens.grantId}`);
  assertSameBase(tokens, carrier.name);
  await providers[tokens.provider].revoke(tokens, request);
}
