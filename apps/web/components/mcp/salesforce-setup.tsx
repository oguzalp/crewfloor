'use client';
import { mcpAppOptionsSchema, type McpAppOptions } from '@crewfloor/shared';
import { Field } from '../shell/common';
import { SelectField } from '../ui/select-field';
import { CallbackAddress, Step, useCallbackAddress } from '../settings/setup-steps';
import { CredentialFields, PageLink } from './app-credential';

const serverPattern = '(platform|custom)/[A-Za-z0-9_\\-]{1,100}';

/** Which org to sign in to, and a server other than the standard record ones (#174). */
export function SalesforceOrg({
  value,
  onChange,
  disabled,
}: {
  value: McpAppOptions;
  onChange: (value: McpAppOptions) => void;
  /** The app exists already: its org and server stay. */
  disabled: boolean;
}) {
  const { environment } = mcpAppOptionsSchema.shape;
  return (
    <>
      <Field label="Org">
        <SelectField
          value={value.environment}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, environment: environment.parse(e.target.value) })}
        >
          <option value="production">Production or Developer Edition</option>
          <option value="sandbox">Sandbox or scratch org</option>
        </SelectField>
      </Field>
      <p className="subtle">
        {value.environment === 'sandbox'
          ? 'Salesforce does not charge for calls to a sandbox.'
          : 'Salesforce charges a production org for these calls by usage. Try a sandbox first.'}{' '}
        It allows 20 tool calls in 10 seconds.
      </p>
      <Field
        label="Server (optional)"
        hint="Empty: Salesforce's standard record servers. Or a name such as custom/my_server."
      >
        <input
          className="font-mono text-xs"
          value={value.server ?? ''}
          disabled={disabled}
          pattern={serverPattern}
          title="platform/… or custom/…"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onChange({ ...value, server: e.target.value.trim() || null })}
        />
      </Field>
    </>
  );
}

export function SalesforceSteps() {
  const callback = useCallbackAddress('salesforce');
  return (
    <ol className="flex list-decimal flex-col gap-5 pl-5">
      <Step title="Turn on the MCP server">
        <PageLink href="https://developer.salesforce.com/docs/platform/hosted-mcp-servers/guide/servers-reference.html">
          Salesforce MCP servers
        </PageLink>
        <p className="text-sm">
          In Setup, open <b>API Catalog → MCP Servers</b> and activate <b>sobject-reads</b>. For{' '}
          <b>Allow changes</b>, activate <b>sobject-all</b>. If you named a server above, activate
          that one.
        </p>
      </Step>
      <Step title="Register Crewfloor as an agent">
        <p className="text-sm">
          Open the <b>Headless Toolkit App</b>, register an agent with the authentication{' '}
          <b>With Salesforce (OAuth)</b>, and enter this as its <b>Redirect URL</b>:
        </p>
        <CallbackAddress {...callback} />
        <p className="subtle">
          An External Client App you made earlier with the <b>mcp_api</b> scope also works if it
          issues JWT-based access tokens.
        </p>
      </Step>
      <Step title="Paste its consumer key and secret">
        <p className="text-sm">
          Under <b>Agent Identity</b>, open the agent, then{' '}
          <b>Authentication → Consumer Key &amp; Secret</b>. A new agent can take 30 minutes to
          work.
        </p>
        <CredentialFields app="salesforce" />
      </Step>
    </ol>
  );
}
