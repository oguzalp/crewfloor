import { type ReactNode } from 'react';
import { type OauthProvider } from '@crewfloor/shared';

export type OauthSteps = {
  /** The provider's page where the app is created. */
  page: { href: string; name: string };
  create: ReactNode;
  /** What to allow, as the provider names it. */
  permissions: string[];
  /** Where the client id and secret are afterwards. */
  credentials: ReactNode;
  /** The provider may refuse a callback address without https, such as a local one. */
  wantsHttps?: boolean;
  extraEnv?: ReactNode;
};

/** Each provider's own side of the setup. Keep it in step with docs/USER_GUIDE.md. */
export const OAUTH_STEPS: Record<OauthProvider, OauthSteps> = {
  gitlab: {
    page: { href: 'https://gitlab.com/-/user_settings/applications', name: 'GitLab applications' },
    create: (
      <>
        Select <b>Add new application</b> and keep <b>Confidential</b> on. On your own GitLab
        server, open <b>Edit profile → Access → Applications</b> there.
      </>
    ),
    permissions: ['api', 'write_repository'],
    credentials: (
      <>
        the <b>Application ID</b> and the <b>Secret</b>
      </>
    ),
    extraEnv: (
      <>
        For your own GitLab server, also add its address as <code>GITLAB_OAUTH_BASE_URL</code>.
      </>
    ),
  },
  bitbucket: {
    page: { href: 'https://bitbucket.org/', name: 'Bitbucket' },
    create: (
      <>
        Open <b>Workspace settings → OAuth consumers → Add consumer</b> and tick{' '}
        <b>This is a private consumer</b>.
      </>
    ),
    permissions: ['Account: Read', 'Repositories: Write', 'Pull requests: Write'],
    credentials: (
      <>
        the consumer&apos;s <b>Key</b> and <b>Secret</b>
      </>
    ),
  },
  linear: {
    page: {
      href: 'https://linear.app/settings/api/applications/new',
      name: 'Linear: new application',
    },
    create: <>Give the application a name. Comments and status changes show under it.</>,
    permissions: [],
    credentials: (
      <>
        the <b>Client ID</b> and <b>Client secret</b>
      </>
    ),
  },
  jira: {
    page: {
      href: 'https://developer.atlassian.com/console/myapps/',
      name: 'Atlassian developer console',
    },
    create: (
      <>
        Create an <b>OAuth 2.0 integration</b>. Add the <b>Jira API</b> under <b>Permissions</b>,
        and the callback address under <b>Authorization</b>.
      </>
    ),
    permissions: ['read:jira-work', 'write:jira-work', 'read:jira-user'],
    credentials: (
      <>
        the <b>Client ID</b> and <b>Secret</b> under <b>Settings</b>
      </>
    ),
    wantsHttps: true,
  },
  asana: {
    page: { href: 'https://app.asana.com/0/my-apps', name: 'Asana developer console' },
    create: (
      <>
        Select <b>Create new app</b>. Add the callback address and the permissions under{' '}
        <b>OAuth</b>, and make the app available to your workspace under <b>Manage distribution</b>.
      </>
    ),
    permissions: [
      'tasks:read',
      'tasks:write',
      'stories:read',
      'stories:write',
      'projects:read',
      'tags:read',
      'tags:write',
      'workspaces:read',
      'workspaces.typeahead:read',
      'users:read',
    ],
    credentials: (
      <>
        the <b>Client ID</b> and <b>Client secret</b> under <b>OAuth</b>
      </>
    ),
    wantsHttps: true,
  },
  notion: {
    page: {
      href: 'https://app.notion.com/developers/connections',
      name: 'Notion developer portal',
    },
    create: (
      <>
        Select <b>New connection</b>, choose <b>OAuth</b> as the authentication method and{' '}
        <b>Any workspace</b> under <b>Installable in</b>. Set the permissions on the{' '}
        <b>Configuration</b> tab afterwards.
      </>
    ),
    permissions: ['Read content', 'Update content', 'Read comments', 'Insert comments'],
    credentials: (
      <>
        the <b>OAuth client ID</b> and <b>OAuth client secret</b> on the <b>Configuration</b> tab
      </>
    ),
    wantsHttps: true,
  },
};
