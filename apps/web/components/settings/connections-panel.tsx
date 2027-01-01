'use client';
import { useState } from 'react';
import Link from 'next/link';
import { OAUTH_PROVIDERS, oauthProviderSchema } from '@crewfloor/shared';
import { KeyRound, Plus, ShieldCheck } from 'lucide-react';
import { Empty, PanelHeading } from '../shell/common';
import { connectionState, relative, runnerOnline } from '../shell/lib/format';
import { useWorkspace } from '../shell/workspace';
import { ConnectionDialog, connectionKinds } from './connection-dialog';
import { GithubAppSetup, GithubAppSetupStatus } from './github-app-setup';
import { OauthConnect, OauthStatus } from './oauth-connect';

type Row = Record<string, any>;

// [badge colour class, text] per connectionState().
const badges = {
  local: ['', 'your own sign-in on the runner host'],
  configured: ['ready', 'configured'],
  missing: ['failed', 'missing'],
  rekey: ['failed', 're-enter key'],
  unknown: ['', 'not checked yet'],
} as const;

/** Connections and their status from the runner's last heartbeat; stored keys never reach the browser. */
export function ConnectionsPanel() {
  const { snapshot, now, act, request } = useWorkspace();
  const runner = snapshot.settings.runner;
  const [editing, setEditing] = useState<Row | null>(null);
  const [open, setOpen] = useState(false);
  const edit = (connection: Row | null) => {
    setEditing(connection);
    setOpen(true);
  };
  const test = (connection: Row) =>
    void act(
      () => request(`/connections/${connection.id}/test`, {}),
      `Testing ${connection.name} on the host runner`,
    );
  const remove = (connection: Row) => {
    if (confirm(`Remove ${connection.name}?`))
      void act(
        () => request(`/connections/${connection.id}`, undefined, 'DELETE'),
        'Connection removed',
      );
  };
  return (
    <section className="panel">
      <PanelHeading
        title="Connections"
        count={snapshot.connections.length}
        right={
          <button className="text-button teal" onClick={() => edit(null)}>
            <Plus size={14} /> Add connection
          </button>
        }
      />
      <div className="flex flex-wrap gap-x-4 gap-y-2 px-3 pb-3">
        <GithubAppSetup />
        {oauthProviderSchema.options.map((provider) => (
          <OauthConnect key={provider} provider={provider} />
        ))}
      </div>
      <p className="subtle px-3 pb-3">
        Apps your agents use while they work, such as Gmail or monday.com, are on{' '}
        <Link href="/mcp" className="underline">
          Apps (MCP)
        </Link>
        .
      </p>
      <GithubAppSetupStatus />
      <OauthStatus />
      {!runnerOnline(runner, now) && (
        <p className="subtle px-3">
          Runner offline
          {runner?.lastSeen ? ` · last report ${relative(runner.lastSeen)}` : ' · no report yet'}
        </p>
      )}
      {snapshot.connections.length ? (
        <div className="provider-settings">
          {snapshot.connections.map((c) => {
            const state = connectionState(
              c as { kind: string; credentialRef: string | null; keyId: string | null },
              runner,
            );
            const [colour, text] = badges[state];
            return (
              <div className="provider-setting" key={c.id} data-testid="connection-row">
                <KeyRound size={20} />
                <div>
                  <h3>{c.name}</h3>
                  <p>{connectionKinds[c.kind] ?? c.kind}</p>
                  {c.credentialRef && <code>{c.credentialRef}</code>}
                  {c.credentialSource === 'sealed' && (
                    <code>sealed key{c.secretHint ? ` ····${c.secretHint}` : ''}</code>
                  )}
                  {c.credentialSource === 'oauth' && <code>signed in with OAuth</code>}
                  {c.baseUrl && <small> · {c.baseUrl}</small>}
                  {state === 'missing' && (
                    <small className="error-text">
                      Set {c.credentialRef} in .env, restart the runner
                    </small>
                  )}
                  {state === 'rekey' && (
                    <small className="error-text">
                      {c.credentialSource === 'oauth'
                        ? 'The runner key changed: reconnect'
                        : 'The runner key changed: edit and paste the key again'}
                    </small>
                  )}
                  {c.checkedAt && (
                    <small
                      className={c.lastError ? 'error-text' : undefined}
                      data-testid="connection-test-result"
                    >
                      {c.lastError ?? c.accountLabel} · tested {relative(c.checkedAt).toLowerCase()}
                    </small>
                  )}
                  <div className="project-actions">
                    {state !== 'local' && (
                      <button className="text-button" onClick={() => test(c)}>
                        Test
                      </button>
                    )}
                    {c.credentialSource === 'oauth' &&
                      oauthProviderSchema.options
                        .filter((p) => OAUTH_PROVIDERS[p].kind === c.kind)
                        .map((p) => <OauthConnect key={p} provider={p} connectionId={c.id} />)}
                    <button className="text-button" onClick={() => edit(c)}>
                      Edit
                    </button>
                    <button className="text-button" onClick={() => remove(c)}>
                      Remove
                    </button>
                  </div>
                </div>
                <span className={`badge ${colour}`}>
                  <span />
                  {text}
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <Empty
          icon={KeyRound}
          title="No connections yet"
          description="A connection tells an agent which API key or local CLI sign-in to use."
        />
      )}
      <div className="panel-footer">
        <ShieldCheck size={14} /> Pasted keys are sealed in your browser to the runner&apos;s key;
        only the runner can read them. Environment variable keys stay in the host .env.
      </div>
      <ConnectionDialog
        // Remount per connection so the key source starts from the edited one.
        key={editing?.id ?? 'new'}
        open={open}
        connection={editing}
        onClose={() => setOpen(false)}
      />
    </section>
  );
}
