'use client';
import { type ReactNode, useEffect, useState } from 'react';
import type { OauthSetup, SignInProvider } from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';
import { CopyButton } from './api-token-dialog';

/** The pieces of a "set up your own app" dialog, shared by Settings and Apps (MCP). */
export function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li>
      <div className="flex flex-col gap-2">
        <strong className="text-sm">{title}</strong>
        {children}
      </div>
    </li>
  );
}

export function Copyable({ text, label }: { text: string; label: string }) {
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
export function useCallbackAddress(provider: SignInProvider) {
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

export function CallbackAddress({ redirectUri, error }: { redirectUri?: string; error?: string }) {
  return (
    <>
      <span className="text-sm">Callback address (redirect URL):</span>
      {error ? (
        <p className="alert error" role="alert">
          {error}
        </p>
      ) : (
        <Copyable text={redirectUri ?? '…'} label="Copy callback address" />
      )}
    </>
  );
}
