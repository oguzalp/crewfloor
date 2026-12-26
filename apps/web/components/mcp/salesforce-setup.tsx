'use client';
import { CallbackAddress, Step, useCallbackAddress } from '../settings/setup-steps';
import { CredentialFields, PageLink } from './app-credential';

/** `shared`: the org has its agent already, so only the new servers are left to turn on. */
export function SalesforceSteps({ shared }: { shared: boolean }) {
  const callback = useCallbackAddress('salesforce');
  const turnOn = (
    <Step title="Turn on the servers">
      <PageLink href="https://developer.salesforce.com/docs/platform/hosted-mcp-servers/guide/servers-reference.html">
        Salesforce MCP servers
      </PageLink>
      <p className="text-sm">
        In Setup, search for <b>MCP Servers</b> and activate each server you selected above.
      </p>
    </Step>
  );
  if (shared) return <ol className="flex list-decimal flex-col gap-5 pl-5">{turnOn}</ol>;
  return (
    <ol className="flex list-decimal flex-col gap-5 pl-5">
      {turnOn}
      <Step title="Register Crewfloor as an agent">
        <p className="text-sm">
          In Setup, assign yourself the permission set <b>Manage Headless Toolkit</b>. Then open{' '}
          <b>Headless Toolkit</b> from the App Launcher and select <b>Start Registration</b>. For
          Crewfloor on your own computer, choose <b>On a user&apos;s local machine</b>, otherwise
          the provider&apos;s server. Keep <b>With Salesforce (OAuth)</b> and enter this as the{' '}
          <b>Redirect URL</b>:
        </p>
        <CallbackAddress {...callback} />
        <p className="subtle">
          You cannot make an External Client App for this by hand any more. One you made earlier
          with the <b>mcp_api</b> scope also works if it issues JWT-based access tokens.
        </p>
      </Step>
      <Step title="Paste its consumer key and secret">
        <p className="text-sm">
          Under <b>Agent Identity</b>, open the agent, then{' '}
          <b>Authentication → Consumer Key &amp; Secret → View in Setup</b>. A new agent can take 30
          minutes to work.
        </p>
        <CredentialFields app="salesforce" />
      </Step>
    </ol>
  );
}
