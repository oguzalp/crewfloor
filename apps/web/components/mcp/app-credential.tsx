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
import { Step } from '../settings/setup-steps';
import { EnableApi, GoogleSteps } from './google-setup';
import { SalesforceSteps } from './salesforce-setup';
import { SlackSteps } from './slack-setup';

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

/** Everything to do before an app can be connected. `shared`: another app's client is reused. */
export function AppSteps({
  app,
  shared,
  allowChanges,
}: {
  app: McpAppId;
  shared: boolean;
  allowChanges: boolean;
}) {
  if (mcpAppProvider(app) === 'google')
    return shared ? (
      <ol className="flex list-decimal flex-col gap-5 pl-5">
        <EnableApi app={app} />
      </ol>
    ) : (
      <GoogleSteps app={app} />
    );
  if (app === 'salesforce') return <SalesforceSteps shared={shared} />;
  if (app === 'slack') return <SlackSteps allowChanges={allowChanges} />;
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
