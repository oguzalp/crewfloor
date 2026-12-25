'use client';
import { MCP_APPS, type McpAppId } from '@crewfloor/shared';
import { CallbackAddress, Step, useCallbackAddress } from '../settings/setup-steps';
import { CredentialFields, PageLink } from './app-credential';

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

export function EnableApi({ app }: { app: McpAppId }) {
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
export function GoogleSteps({ app }: { app: McpAppId }) {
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
