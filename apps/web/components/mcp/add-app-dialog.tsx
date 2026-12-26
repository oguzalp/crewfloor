'use client';
import { useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import {
  MCP_APPS,
  MCP_OAUTH_PROVIDERS,
  mcpAppIdSchema,
  mcpAppProvider,
  type McpAppId,
} from '@crewfloor/shared';
import { Button } from '../ui/button';
import { Dialog } from '../ui/dialog';
import { useWorkspace } from '../shell/workspace';
import { openSignIn } from '../settings/oauth-connect';
import { AllowChanges, AppSteps, sealCredential, useSealKey } from './app-credential';
import { AppLogo } from './app-logo';
import type { McpServerRow } from './mcp-format';
import { newSalesforce, SalesforceOrg, salesforceOrgs } from './salesforce-org';

/** #174: pick an app from the list, set it up once and sign in. */
export function AddAppDialog({ onClose }: { onClose: () => void }) {
  const [app, setApp] = useState<McpAppId | null>(null);
  if (app) return <SetUpApp key={app} app={app} onBack={() => setApp(null)} onClose={onClose} />;
  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="Add app"
      description="Agents use an app only after you give them access to it."
    >
      <div className="dialog-body">
        <ul className="-my-3 flex flex-col">
          {mcpAppIdSchema.options.map((id) => (
            <li
              key={id}
              className="flex items-center gap-3 border-b border-line py-3 last:border-b-0"
            >
              <AppLogo app={id} />
              <div className="min-w-0 flex-1">
                <strong className="text-sm">{MCP_APPS[id].label}</strong>
                <small className="block text-xs text-muted">{MCP_APPS[id].about}</small>
              </div>
              <Button
                variant="outline"
                size="sm"
                aria-label={`Add ${MCP_APPS[id].label}`}
                onClick={() => setApp(id)}
              >
                <Plus size={14} /> Add
              </Button>
            </li>
          ))}
        </ul>
        <p className="subtle">
          For any other MCP server, close this and select <b>MCP server</b>.
        </p>
      </div>
    </Dialog>
  );
}

function SetUpApp({
  app,
  onBack,
  onClose,
}: {
  app: McpAppId;
  onBack: () => void;
  onClose: () => void;
}) {
  const { snapshot, request, refresh } = useWorkspace();
  const sealKey = useSealKey();
  const { label } = MCP_APPS[app];
  const provider = mcpAppProvider(app);
  // The client of another app of the provider, if this runner can still open it.
  const donor = (snapshot.mcpServers as McpServerRow[]).find(
    (s) =>
      provider &&
      MCP_OAUTH_PROVIDERS[provider].accountWide &&
      s.app &&
      mcpAppProvider(s.app) === provider &&
      s.clientKeyId &&
      s.clientKeyId === sealKey?.keyId,
  );
  const [ownClient, setOwnClient] = useState(false);
  const salesforce = app === 'salesforce';
  const orgs = salesforceOrgs(snapshot.mcpServers as McpServerRow[], sealKey?.keyId);
  const [choice, setChoice] = useState(() => newSalesforce(orgs[0]));
  const shared = salesforce ? !!choice.sameOrgAs : !!donor && !ownClient;
  const [allowChanges, setAllowChanges] = useState(false);
  // Made by an earlier try whose sign-in did not open: the next try goes on with it.
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const connect = async (form: FormData) => {
    setBusy(true);
    setError('');
    try {
      const sealed = shared ? null : await sealCredential(app, form, sealKey);
      let id = created;
      if (!id) {
        const { sameOrgAs, org, servers } = choice;
        const body = {
          app,
          [provider ? 'client' : 'token']: sealed,
          ...(salesforce && { sameOrgAs, options: org, servers }),
        };
        id = ((await request('/mcp-servers/apps', body)) as { id: string }).id;
        setCreated(id);
      } else if (sealed) await request(`/mcp-servers/${id}/credential`, sealed, 'PUT');
      if (provider) {
        const attempt = (await request(`/mcp-servers/${id}/sign-in`, { allowChanges })) as {
          id: string;
        };
        return await openSignIn(request, attempt.id);
      }
      await refresh();
      onClose();
    } catch (e: any) {
      setError(e.message);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  // Salesforce: the chosen servers decide it.
  const changes = provider && !salesforce && (
    <AllowChanges app={app} checked={allowChanges} onChange={setAllowChanges} />
  );

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={`Add ${label}`}
      description={
        provider && !shared
          ? salesforce
            ? 'You register Crewfloor as an agent in your org, once. It needs an admin.'
            : app === 'slack'
              ? 'You create a Slack app of your own, once. Your workspace may ask an admin to approve it.'
              : `${MCP_OAUTH_PROVIDERS[provider].label} asks for a client of your own. You create it once and use it for every ${MCP_OAUTH_PROVIDERS[provider].label} app.`
          : 'Set it up once, then choose who may use it.'
      }
    >
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          void connect(new FormData(e.currentTarget));
        }}
      >
        {salesforce && (
          <SalesforceOrg value={choice} orgs={orgs} onChange={setChoice} disabled={!!created} />
        )}
        {/* What the new Slack app may do is part of its setup. */}
        {app === 'slack' && changes}
        <AppSteps app={app} shared={shared} allowChanges={allowChanges} />
        {provider && donor && (
          <p className="subtle">
            {shared ? `Uses the client of ${donor.name}. ` : ''}
            <button
              type="button"
              className="text-button"
              onClick={() => setOwnClient((value) => !value)}
            >
              {shared ? 'Use another client' : `Use the client of ${donor.name}`}
            </button>
          </p>
        )}
        {app !== 'slack' && changes}
        {!sealKey && (
          <p className="alert error" role="alert">
            The runner has not reported its key yet: start it first.
          </p>
        )}
        {error && (
          <p className="alert error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <Button type="button" variant="ghost" className="mr-auto" onClick={onBack}>
            Back
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={busy || !sealKey || (salesforce && !choice.servers.length)}>
            {busy && <Loader2 size={15} className="spin" />}
            {provider ? `Connect with ${MCP_OAUTH_PROVIDERS[provider].label}` : `Add ${label}`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
