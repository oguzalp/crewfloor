'use client';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Link2, Loader2 } from 'lucide-react';
import {
  codeHostSchema,
  OAUTH_PROVIDERS,
  signInLabel,
  type OauthAttempt,
  type OauthProvider,
} from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';
import { OauthSetupDialog } from './oauth-setup-dialog';

const POLL_MS = 1000;
const wait = () => new Promise((r) => setTimeout(r, POLL_MS));

/** Waits for the runner's sign-in address, then takes this tab to the provider. */
export async function openSignIn(request: (path: string) => Promise<unknown>, attemptId: string) {
  for (let i = 0; i < 30; i++) {
    const attempt = (await request(`/oauth/attempts/${attemptId}`)) as OauthAttempt;
    if (attempt.error) throw new Error(attempt.error);
    if (attempt.authorizeUrl) return window.location.assign(attempt.authorizeUrl);
    await wait();
  }
  throw new Error('The runner did not answer. Is it running?');
}

/**
 * #9: "Connect with …": the runner makes the sign-in address, then this tab goes there. Without the
 * provider's OAuth app on the runner it opens the setup steps instead.
 */
export function OauthConnect({
  provider,
  connectionId = null,
}: {
  provider: OauthProvider;
  connectionId?: string | null;
}) {
  const { snapshot, act, request } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState(false);
  const ready = !!snapshot.settings.runner?.oauthProviders?.includes(provider);
  const { label } = OAUTH_PROVIDERS[provider];
  const connect = async () => {
    const { id } = (await request(`/oauth/${provider}/start`, { connectionId })) as { id: string };
    await openSignIn(request, id);
  };
  const signIn = () => {
    setBusy(true);
    void act(connect, `Opening ${label}`).finally(() => setBusy(false));
  };
  return (
    <>
      <button
        className="text-button"
        disabled={busy}
        onClick={() => (ready ? signIn() : setSetup(true))}
      >
        {busy ? <Loader2 size={14} className="spin" /> : <Link2 size={14} />}{' '}
        {connectionId ? 'Reconnect' : `Connect with ${label}`}
      </button>
      {setup && (
        <OauthSetupDialog
          provider={provider}
          ready={ready}
          onClose={() => setSetup(false)}
          onConnect={() => {
            setSetup(false);
            signIn();
          }}
        />
      )}
    </>
  );
}

/** After the provider sends the browser back: the sign-in's progress and its outcome. */
export function OauthStatus() {
  const { snapshot, request, refresh } = useWorkspace();
  const id = useSearchParams().get('oauth');
  const [attempt, setAttempt] = useState<OauthAttempt | null>(null);
  useEffect(() => {
    if (!id || id === 'expired') return;
    let stop = false;
    void (async () => {
      while (!stop) {
        const next = (await request(`/oauth/attempts/${id}`).catch(
          () => null,
        )) as OauthAttempt | null;
        if (stop) return;
        setAttempt(next);
        if (next?.status !== 'exchanging') return void refresh();
        await wait();
      }
    })();
    return () => {
      stop = true;
    };
  }, [id, request, refresh]);
  if (id === 'expired')
    return (
      <p className="alert error mx-3" role="alert">
        The sign-in expired or was already used. Connect again.
      </p>
    );
  if (!id || !attempt) return null;
  const app = snapshot.mcpServers.find((x) => x.id === attempt.mcpServerId);
  const label = app ? String(app.name) : signInLabel(attempt.provider);
  const next = app
    ? 'Choose who may use it under Access.'
    : codeHostSchema.safeParse(attempt.provider).success
      ? 'Pick it as a code host connection in Settings → Projects.'
      : `Pick the connection in a ${label} task source.`;
  return (
    <p className={`alert mx-3${attempt.status === 'failed' ? ' error' : ''}`} role="status">
      {attempt.status === 'done'
        ? `${label} is connected. ${next}`
        : (attempt.error ?? `The runner is finishing the ${label} sign-in…`)}
    </p>
  );
}
