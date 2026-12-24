'use client';
import { ExternalLink } from 'lucide-react';
import {
  MCP_APPS,
  mcpAppProvider,
  sealSecret,
  type McpAppId,
  type SealedValue,
  type SealKey,
} from '@crewfloor/shared';
import { Field } from '../shell/common';
import { useWorkspace } from '../shell/workspace';
import { CallbackAddress, Step, useCallbackAddress } from '../settings/setup-steps';
import { SalesforceSteps } from './salesforce-setup';

/** Seals the form's pasted values for one app, in the browser, to the runner's key (#219). */
export async function sealCredential(
  app: McpAppId,
  form: FormData,
  key: SealKey | undefined,
): Promise<SealedValue> {
  if (!key) throw new Error('Start the runner first: the values are sealed to it');
  const text = (name: string) => String(form.get(name) ?? '').trim();
  const provider = mcpAppProvider(app);
  const value = provider
    ? { provider, id: text('clientId'), secret: text('clientSecret') || null }
    : { app, token: text('token') };
  // Only Salesforce has clients without a secret.
  const missing = Object.entries(value).some(
    ([name, x]) => !x && !(name === 'secret' && provider === 'salesforce'),
  );
  if (missing) throw new Error('Fill in every field');
  return { sealed: await sealSecret(JSON.stringify(value), key), keyId: key.keyId };
}

export const useSealKey = () =>
  useWorkspace().snapshot.settings.runner?.sealKey as SealKey | undefined;

export function PageLink({ href, children }: { href: string; children: string }) {
  return (
    <a className="text-button teal self-start" href={href} target="_blank" rel="noreferrer">
      <ExternalLink size={14} /> {children}
    </a>
  );
}

const secretInput = { type: 'password', autoComplete: 'off', spellCheck: false, maxLength: 4000 };

/** The pasted values themselves; both kinds of app use uncontrolled fields of the parent form. */
export function CredentialFields({ app }: { app: McpAppId }) {
  if (!mcpAppProvider(app))
    return (
      <Field label="API token" hint="Encrypted in this browser to the runner; never shown again.">
        <input name="token" required {...secretInput} />
      </Field>
    );
  const salesforce = app === 'salesforce';
  return (
    <>
      <Field label={salesforce ? 'Consumer key' : 'Client ID'}>
        <input
          name="clientId"
          required
          className="font-mono text-xs"
          autoComplete="off"
          spellCheck={false}
          maxLength={500}
        />
      </Field>
      <Field
        label={salesforce ? 'Consumer secret' : 'Client secret'}
        hint={`${salesforce ? 'Leave empty if your org does not require one. ' : ''}Encrypted in this browser to the runner; never shown again.`}
      >
        <input name="clientSecret" required={!salesforce} {...secretInput} />
      </Field>
    </>
  );
}

const GOOGLE_API: Partial<Record<McpAppId, string>> = {
  gmail: 'gmail',
  'google-drive': 'drive',
  'google-calendar': 'calendar-json',
};
const GOOGLE_MCP: Partial<Record<McpAppId, string>> = {
  gmail: 'gmailmcp',
  'google-drive': 'drivemcp',
  'google-calendar': 'calendarmcp',
};

function EnableApi({ app }: { app: McpAppId }) {
  const { label } = MCP_APPS[app];
  const apis = [GOOGLE_API[app], GOOGLE_MCP[app]].map((x) => `${x}.googleapis.com`).join(',');
  return (
    <Step title={`Turn on ${label} in your Google Cloud project`}>
      <PageLink href={`https://console.cloud.google.com/flows/enableapi?apiid=${apis}`}>
        {`Enable the ${label} APIs`}
      </PageLink>
      <p className="text-sm">
        Pick a project, or create one, and use the same project in every step. This turns on both
        the {label} API and its MCP server.
      </p>
    </Step>
  );
}

/** The steps before the first app of Google; the next ones only need their API turned on. */
function GoogleSteps({ app }: { app: McpAppId }) {
  const callback = useCallbackAddress('google');
  return (
    <ol className="flex list-decimal flex-col gap-5 pl-5">
      <EnableApi app={app} />
      <Step title="Say who may sign in">
        <PageLink href="https://console.cloud.google.com/auth/audience">Google audience</PageLink>
        <p className="text-sm">
          With Google Workspace, choose <b>Internal</b>. With a personal account, choose{' '}
          <b>External</b> and add your address under <b>Test users</b>.
        </p>
        <p className="subtle">
          While an External app is in <b>Testing</b>, Google ends each sign-in after 7 days, and you
          connect again.
        </p>
      </Step>
      <Step title="Create the client">
        <PageLink href="https://console.cloud.google.com/auth/clients">Google clients</PageLink>
        <p className="text-sm">
          Select <b>Create client</b>, type <b>Web application</b>. If Google shows{' '}
          <b>Use this client for an AI-powered agent</b>, tick it. Add this under{' '}
          <b>Authorized redirect URIs</b>:
        </p>
        <CallbackAddress {...callback} />
      </Step>
      <Step title="Paste its ID and secret">
        <CredentialFields app={app} />
      </Step>
    </ol>
  );
}

/** Everything to do before an app can be connected. `shared`: another app's client is reused. */
export function AppSteps({ app, shared }: { app: McpAppId; shared: boolean }) {
  if (mcpAppProvider(app) === 'google')
    return shared ? (
      <ol className="flex list-decimal flex-col gap-5 pl-5">
        <EnableApi app={app} />
      </ol>
    ) : (
      <GoogleSteps app={app} />
    );
  if (app === 'salesforce') return <SalesforceSteps />;
  return (
    <ol className="flex list-decimal flex-col gap-5 pl-5">
      <Step title="Copy your personal API token">
        <PageLink href="https://developer.monday.com/api-reference/docs/authentication">
          Where to find it
        </PageLink>
        <p className="text-sm">
          In monday.com, select your picture, then <b>Developers → API token → Show</b>. Agents can
          do everything this token can; limit them to single tools under <b>Access</b>.
        </p>
      </Step>
      <Step title="Paste it">
        <CredentialFields app={app} />
      </Step>
    </ol>
  );
}

export function AllowChanges({
  app,
  checked,
  onChange,
}: {
  app: McpAppId;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        Allow changes
      </label>
      <p className="subtle">
        {MCP_APPS[app].about}.{' '}
        {app === 'salesforce'
          ? 'Without it, agents use the server that can only read.'
          : 'Without it, the sign-in asks for read access only.'}
      </p>
    </div>
  );
}
