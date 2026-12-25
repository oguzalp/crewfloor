'use client';
import { mcpAppScopes } from '@crewfloor/shared';
import { Copyable, Step, useCallbackAddress } from '../settings/setup-steps';
import { CredentialFields, PageLink } from './app-credential';

/** What Slack creates the app from (#174): the permissions it may ask for and its MCP access. */
const slackManifest = (redirectUri: string, allowChanges: boolean) => ({
  display_information: { name: 'Crewfloor' },
  // Without a bot user Slack does not let people sign in to the app, and it refuses a bot user
  // without a bot scope. Crewfloor's sign-in asks for user scopes only and never uses the bot.
  features: { bot_user: { display_name: 'Crewfloor', always_online: false } },
  oauth_config: {
    redirect_urls: [redirectUri],
    scopes: { bot: ['users:read'], user: mcpAppScopes('slack', allowChanges) },
  },
  settings: {
    is_mcp_enabled: true,
    org_deploy_enabled: false,
    socket_mode_enabled: false,
    token_rotation_enabled: false,
  },
});

export function SlackSteps({ allowChanges }: { allowChanges: boolean }) {
  const { redirectUri, error } = useCallbackAddress('slack');
  return (
    <ol className="flex list-decimal flex-col gap-5 pl-5">
      <Step title="Create the Slack app">
        <PageLink href="https://api.slack.com/apps?new_app=1">Create a Slack app</PageLink>
        <p className="text-sm">
          Choose <b>From a manifest</b>, pick your workspace, and replace the JSON with this:
        </p>
        {error ? (
          <p className="alert error" role="alert">
            {error}
          </p>
        ) : (
          <Copyable
            text={redirectUri ? JSON.stringify(slackManifest(redirectUri, allowChanges)) : '…'}
            label="Copy manifest"
          />
        )}
        <p className="subtle">It holds the callback address and the permissions chosen above.</p>
      </Step>
      <Step title="Paste its ID and secret">
        <p className="text-sm">
          In the app&apos;s settings, open <b>Basic Information → App Credentials</b>.
        </p>
        <CredentialFields app="slack" />
      </Step>
    </ol>
  );
}
