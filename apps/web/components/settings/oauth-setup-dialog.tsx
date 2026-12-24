'use client';
import { type ReactNode, useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import {
  OAUTH_PROVIDERS,
  oauthClientVars,
  type OauthProvider,
  type OauthSetup,
} from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { useWorkspace } from '../shell/workspace';
import { CopyButton } from './api-token-dialog';
import { connectionKinds } from './connection-kinds';
import { OAUTH_STEPS } from './oauth-steps';

function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li>
      <div className="flex flex-col gap-2">
        <strong className="text-sm">{title}</strong>
        {children}
      </div>
    </li>
  );
}

function Copyable({ text, label }: { text: string; label: string }) {
  return (
    <div className="flex items-start gap-2">
      <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all rounded border border-line bg-panel-2 p-2">
        {text}
      </pre>
      <CopyButton text={text} label={label} />
    </div>
  );
}

/** The callback address comes from the API, which sends the same one with every sign-in. */
function useCallbackAddress(provider: OauthProvider) {
  const { request } = useWorkspace();
  const [setup, setSetup] = useState<{ redirectUri?: string; error?: string }>({});
  useEffect(() => {
    let stop = false;
    request(`/oauth/${provider}/setup`).then(
      (value) => !stop && setSetup(value as OauthSetup),
      (e: Error) => !stop && setSetup({ error: e.message }),
    );
    return () => {
      stop = true;
    };
  }, [provider, request]);
  return setup;
}

/** How to set up a provider's OAuth app, for a runner that has none in its `.env` yet. */
export function OauthSetupDialog({
  provider,
  ready,
  onConnect,
  onClose,
}: {
  provider: OauthProvider;
  /** The runner reports the app: the last step is open. */
  ready: boolean;
  onConnect: () => void;
  onClose: () => void;
}) {
  const { redirectUri, error } = useCallbackAddress(provider);
  const { label, kind } = OAUTH_PROVIDERS[provider];
  const steps = OAUTH_STEPS[provider];
  const vars = oauthClientVars(provider);
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={`Set up ${label}`}
      description={`Create your own app at ${label} once; after that, connecting takes one click.`}
    >
      <div className="dialog-form">
        <p className="subtle">
          Want it quicker? <b>Add connection → {connectionKinds[kind]}</b> needs no app.
        </p>
        <ol className="flex list-decimal flex-col gap-5 pl-5">
          <Step title={`Create the app at ${label}`}>
            <a
              className="text-button teal self-start"
              href={steps.page.href}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={14} /> {steps.page.name}
            </a>
            <p className="text-sm">{steps.create}</p>
            <span className="text-sm">Callback address (redirect URL):</span>
            {error ? (
              <p className="alert error" role="alert">
                {error}
              </p>
            ) : (
              <Copyable text={redirectUri ?? '…'} label="Copy callback address" />
            )}
            {steps.wantsHttps && redirectUri?.startsWith('http:') && (
              <p className="subtle">
                {label} may refuse an address that starts with <code>http://</code>. If it does, use{' '}
                <b>Add connection</b> instead.
              </p>
            )}
            {steps.permissions.length > 0 && (
              <p className="text-sm">
                Permissions:{' '}
                {steps.permissions.map((permission, i) => (
                  <span key={permission}>
                    {i > 0 && ', '}
                    <code>{permission}</code>
                  </span>
                ))}
              </p>
            )}
          </Step>
          <Step title="Add its ID and secret to .env">
            <p className="text-sm">
              Fill in {steps.credentials}. The file is on the computer that runs your agents:{' '}
              <code>crewfloor config</code> shows where, and in a clone it is in the project folder.
            </p>
            <Copyable text={`${vars.id}=\n${vars.secret}=`} label="Copy .env lines" />
            {steps.extraEnv && <p className="subtle">{steps.extraEnv}</p>}
          </Step>
          <Step title="Restart Crewfloor when no run is active">
            <Copyable text="crewfloor restart" label="Copy restart command" />
            <p className="subtle">
              In a clone: <code>pnpm stop:local &amp;&amp; pnpm start:local</code>
            </p>
          </Step>
          <Step title={`Connect with ${label}`}>
            <p className="text-sm" role="status">
              {ready
                ? `The ${label} app is set up. Sign in to finish.`
                : 'Not set up yet. This changes by itself once Crewfloor has restarted with both values.'}
            </p>
          </Step>
        </ol>
        <div className="dialog-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button type="button" disabled={!ready} onClick={onConnect}>
            Connect with {label}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
