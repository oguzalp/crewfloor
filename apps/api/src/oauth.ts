import { Router } from 'express';
import { z } from 'zod';
import { and, eq, gt, lt, sql as dsql } from 'drizzle-orm';
import {
  gitlabBase,
  OAUTH_PROVIDERS,
  oauthAuthorizeUrl,
  oauthCallbackPath,
  oauthExchangeResultSchema,
  oauthProviderSchema,
  oauthStartRequestSchema,
  oauthStartResultSchema,
  oauthTokensSchema,
  redact,
  type OauthAttempt,
  type OauthProvider,
  type OauthSetup,
} from '@crewfloor/shared';
import { NotFoundError } from './agents.js';
import { config } from './config.js';
import { db } from './db.js';
import { freeName } from './github-app-setup.js';
import * as s from './schema.js';

/** #9: "Connect with …". The runner talks to the provider; the API moves sealed tokens around. */
const TTL_MS = 15 * 60_000;
const fresh = () => gt(s.oauthAttempts.createdAt, new Date(Date.now() - TTL_MS));
const guid = (raw: string) => z.guid().parse(raw);
const redirectUri = (provider: OauthProvider) =>
  `${config.origin.replace(/\/$/, '')}${oauthCallbackPath(provider)}`;
const oneLine = (error: string) => redact(error).replace(/\s+/g, ' ').slice(0, 500);
/** GitLab's instance as the runner names it; no other provider has one. */
function instance(provider: OauthProvider, baseUrl: string | null) {
  if (provider !== 'gitlab') return null;
  if (!baseUrl || gitlabBase(baseUrl) !== baseUrl) throw new Error('Unexpected GitLab address');
  return baseUrl;
}
const settle = (id: string, from: string, error: string) =>
  db
    .update(s.oauthAttempts)
    .set({ status: 'failed', error: oneLine(error), authorizeUrl: null })
    .where(and(eq(s.oauthAttempts.id, id), eq(s.oauthAttempts.status, from)));

export const oauthRoutes = Router();

// Admin only, reads too (roles.ts).
/** The callback address a person registers with the provider: the one a sign-in will send. */
oauthRoutes.get('/oauth/:provider/setup', (req, res) => {
  const provider = oauthProviderSchema.parse(req.params.provider);
  res.json({ redirectUri: redirectUri(provider) } satisfies OauthSetup);
});

oauthRoutes.post('/oauth/:provider/start', async (req, res) => {
  const provider = oauthProviderSchema.parse(req.params.provider);
  const { connectionId } = oauthStartRequestSchema.parse(req.body ?? {});
  if (connectionId) {
    const [c] = await db.select().from(s.connections).where(eq(s.connections.id, connectionId));
    if (!c) throw new NotFoundError('Connection not found');
    if (c.credentialSource !== 'oauth' || c.kind !== OAUTH_PROVIDERS[provider].kind)
      throw new Error(`This is not a ${OAUTH_PROVIDERS[provider].label} OAuth connection`);
  }
  await db
    .delete(s.oauthAttempts)
    .where(lt(s.oauthAttempts.createdAt, new Date(Date.now() - 24 * 60 * 60_000)));
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(s.oauthAttempts)
      .values({ provider, connectionId })
      .returning({ id: s.oauthAttempts.id });
    await tx.insert(s.commands).values({
      type: 'oauth.start',
      payload: { attemptId: row.id, provider, redirectUri: redirectUri(provider) },
    });
    return row.id;
  });
  res.status(202).json({ id });
});

oauthRoutes.get('/oauth/attempts/:id', async (req, res) => {
  const [row] = await db
    .select()
    .from(s.oauthAttempts)
    .where(eq(s.oauthAttempts.id, guid(req.params.id)));
  if (!row) throw new NotFoundError('Sign-in not found');
  const { id, provider, status, authorizeUrl, connectionId, error } = row;
  res.json({ id, provider, status, authorizeUrl, connectionId, error } as OauthAttempt);
});

/**
 * The provider sends the browser here. As with the GitHub App callback, the SameSite=strict session
 * cookie stays behind, so the single-use `state` of a sign-in an admin just started is the credential.
 */
export const oauthCallbackRoutes = Router();
oauthCallbackRoutes.get('/oauth/callback/:provider', async (req, res) => {
  const back = (value: string) =>
    res.redirect(303, `${config.origin}/settings/connections?oauth=${value}`);
  const query = z
    .object({ state: z.string(), code: z.string().max(2000).optional() })
    .safeParse(req.query);
  const provider = oauthProviderSchema.safeParse(req.params.provider);
  if (!query.success || !provider.success) return back('expired');
  const { state, code } = query.data;
  const id = await db.transaction(async (tx) => {
    // One statement claims the state, so a repeated callback finds nothing.
    const [row] = await tx
      .update(s.oauthAttempts)
      .set({
        status: code ? 'exchanging' : 'failed',
        error: code ? null : `${OAUTH_PROVIDERS[provider.data].label} access was not granted`,
        state: null,
        authorizeUrl: null,
      })
      .where(
        and(
          eq(s.oauthAttempts.state, state),
          eq(s.oauthAttempts.provider, provider.data),
          eq(s.oauthAttempts.status, 'waiting'),
          fresh(),
        ),
      )
      .returning({ id: s.oauthAttempts.id });
    if (row && code)
      await tx.insert(s.commands).values({
        type: 'oauth.exchange',
        payload: {
          attemptId: row.id,
          provider: provider.data,
          code,
          redirectUri: redirectUri(provider.data),
        },
      });
    return row?.id;
  });
  back(id ?? 'expired');
});

oauthRoutes.post('/runner/oauth/attempts/:id/start', async (req, res) => {
  const id = guid(req.params.id);
  const result = oauthStartResultSchema.parse(req.body);
  if ('error' in result) {
    await settle(id, 'starting', result.error);
    return void res.json({ ok: true });
  }
  const [row] = await db.select().from(s.oauthAttempts).where(eq(s.oauthAttempts.id, id));
  const provider = oauthProviderSchema.safeParse(row?.provider);
  // The browser is sent to this address: only the provider's own page is accepted.
  if (
    !provider.success ||
    !result.authorizeUrl.startsWith(
      `${oauthAuthorizeUrl(provider.data, instance(provider.data, result.baseUrl))}?`,
    )
  )
    throw new Error('Unexpected authorize URL');
  await db
    .update(s.oauthAttempts)
    .set({ status: 'waiting', state: result.state, authorizeUrl: result.authorizeUrl })
    .where(and(eq(s.oauthAttempts.id, id), eq(s.oauthAttempts.status, 'starting')));
  res.json({ ok: true });
});

oauthRoutes.post('/runner/oauth/attempts/:id/result', async (req, res) => {
  const id = guid(req.params.id);
  const result = oauthExchangeResultSchema.parse(req.body);
  if ('error' in result) {
    await settle(id, 'exchanging', result.error);
    return void res.json({ ok: true });
  }
  const account = result.accountLabel === null ? null : redact(result.accountLabel);
  await db.transaction(async (tx) => {
    const [attempt] = await tx
      .select()
      .from(s.oauthAttempts)
      .where(and(eq(s.oauthAttempts.id, id), eq(s.oauthAttempts.status, 'exchanging')))
      .for('update');
    if (!attempt) return;
    const provider = oauthProviderSchema.parse(attempt.provider);
    const { label, kind } = OAUTH_PROVIDERS[provider];
    const tokens = {
      sealedSecret: result.sealed,
      keyId: result.keyId,
      oauthGrant: result.grantId,
      oauthScopes: result.scopes,
      tokenExpiresAt: result.expiresAt ? new Date(result.expiresAt) : null,
      accountLabel: account,
      // #77: the token goes only to merge requests on this instance (code-host.ts).
      baseUrl: instance(provider, result.baseUrl),
      checkedAt: new Date(),
      lastError: null,
    };
    let connectionId = attempt.connectionId;
    if (connectionId)
      await tx
        .update(s.connections)
        .set(tokens)
        .where(
          and(eq(s.connections.id, connectionId), eq(s.connections.credentialSource, 'oauth')),
        );
    else {
      const name = await freeName(`${label}${account ? ` ${account}` : ''}`.slice(0, 90));
      [{ id: connectionId }] = await tx
        .insert(s.connections)
        .values({ name, kind, credentialSource: 'oauth', ...tokens })
        .returning({ id: s.connections.id });
    }
    await tx
      .update(s.oauthAttempts)
      .set({ status: 'done', connectionId })
      .where(eq(s.oauthAttempts.id, id));
  });
  res.json({ ok: true });
});

/**
 * Refreshed tokens. Stored only for the same grant and only if they last longer than the ones held,
 * so a late post or one from before a reconnect never brings back a used refresh token.
 */
oauthRoutes.post('/runner/oauth/tokens', async (req, res) => {
  const { grantId, sealed, keyId, expiresAt, scopes } = oauthTokensSchema.parse(req.body);
  await db
    .update(s.connections)
    .set({
      sealedSecret: sealed,
      keyId,
      oauthScopes: scopes,
      tokenExpiresAt: expiresAt ? new Date(expiresAt) : null,
    })
    .where(
      and(
        eq(s.connections.oauthGrant, grantId),
        dsql`(${s.connections.tokenExpiresAt} IS NULL OR ${s.connections.tokenExpiresAt} < ${expiresAt}::timestamptz)`,
      ),
    );
  res.json({ ok: true });
});
