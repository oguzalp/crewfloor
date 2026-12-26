'use client';
import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { MCP_APPS, mcpAppProvider, mcpAppScopes } from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Drawer } from '../ui/drawer';
import { Field } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { openSignIn } from '../settings/oauth-connect';
import { AllowChanges, CredentialFields, sealCredential, useSealKey } from './app-credential';
import { appState, appSummary, type McpServerRow } from './mcp-format';

/** An added app: rename it, connect it again, replace what it signs in with, or remove it. */
export function AppDrawer({ server, onClose }: { server: McpServerRow; onClose: () => void }) {
  const { request, refresh } = useWorkspace();
  const sealKey = useSealKey();
  const app = server.app!;
  const { label } = MCP_APPS[app];
  const oauth = mcpAppProvider(app) !== null;
  const state = appState(server, sealKey?.keyId);
  // Without a client this runner can open there is nothing to sign in with.
  const lostClient = oauth && server.clientKeyId !== sealKey?.keyId;
  const [name, setName] = useState(server.name);
  const [allowChanges, setAllowChanges] = useState(server.allowChanges);
  const [replacing, setReplacing] = useState(lostClient || (!oauth && state === 'rekey'));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (call: () => Promise<unknown>, close = true) => {
    setBusy(true);
    setError('');
    try {
      await call();
      await refresh();
      if (close) onClose();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const connect = () =>
    run(async () => {
      const attempt = (await request(`/mcp-servers/${server.id}/sign-in`, { allowChanges })) as {
        id: string;
      };
      await openSignIn(request, attempt.id);
    }, false);
  const save = (form: FormData) =>
    run(
      async () => {
        if (name !== server.name) await request(`/mcp-servers/${server.id}`, { name }, 'PATCH');
        if (replacing) {
          const sealed = await sealCredential(app, form, sealKey);
          await request(`/mcp-servers/${server.id}/credential`, sealed, 'PUT');
          setReplacing(false);
        }
      },
      !(replacing && oauth),
    );
  const remove = () => {
    if (confirm(`Remove ${server.name}? Its sign-in is deleted.`))
      void run(() => request(`/mcp-servers/${server.id}`, undefined, 'DELETE'));
  };

  return (
    <Drawer open onOpenChange={(open) => !open && onClose()} title={server.name} resizeKey="mcp">
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save(new FormData(e.currentTarget));
        }}
      >
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <p className="text-sm">{appSummary(server)}</p>
        {state === 'rekey' && (
          <p className="alert error">The runner key changed, so {label} must be connected again.</p>
        )}
        <Field label="Name" hint="Agents see its tools under this name.">
          <input
            className="font-mono"
            required
            value={name}
            spellCheck={false}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        {replacing ? (
          <CredentialFields app={app} />
        ) : (
          <button
            type="button"
            className="text-button teal self-start"
            onClick={() => setReplacing(true)}
          >
            {oauth
              ? `Replace the ${app === 'salesforce' ? 'consumer key' : 'client ID'} and secret`
              : 'Replace the token'}
          </button>
        )}
        {oauth && (
          <>
            {!server.appOptions.server && (
              <AllowChanges app={app} checked={allowChanges} onChange={setAllowChanges} />
            )}
            {app === 'slack' && allowChanges && !server.allowChanges && (
              <p className="subtle">
                First add{' '}
                {mcpAppScopes(app, true).slice(mcpAppScopes(app, false).length).join(', ')} in your
                Slack app, under OAuth &amp; Permissions → User Token Scopes.
              </p>
            )}
            {app === 'salesforce' && (
              <p className="subtle">
                The servers of one org share a sign-in and its consumer key. For another server or
                org, select <b>Add app</b> again.
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              className="self-start"
              disabled={busy || lostClient || replacing}
              title={lostClient || replacing ? 'Save the client first' : undefined}
              onClick={() => void connect()}
            >
              {state === 'connect' ? 'Connect' : 'Reconnect'}
            </Button>
            {state === 'ready' && allowChanges !== server.allowChanges && (
              <p className="subtle">Reconnect to change what {label} allows.</p>
            )}
          </>
        )}
        <div className="dialog-actions">
          <Button
            type="button"
            variant="destructive"
            className="mr-auto"
            disabled={busy}
            onClick={remove}
          >
            Remove
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy}>{busy ? <Loader2 size={15} className="spin" /> : 'Save'}</Button>
        </div>
      </form>
    </Drawer>
  );
}
