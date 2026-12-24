---
title: Connect Bitbucket
description: Sign in to Bitbucket Cloud so agents can open pull requests.
---

With Bitbucket connected, agents can push code and open pull requests, and a workflow can merge them. This works with Bitbucket Cloud, not with Bitbucket Data Center. Issues from Bitbucket can't be brought in as tasks.

## Sign in with your own app

Bitbucket calls the app an OAuth consumer.

### 1. Register it in Bitbucket

1. Open your workspace, select the cog at the top and then **Workspace settings**.
2. In the sidebar, under **Apps and features**, select **OAuth consumers**, then **Add consumer**.
3. Enter a name, such as `Crewfloor`.
4. Enter this as the **Callback URL**:

   ```text
   http://127.0.0.1:4311/api/v1/oauth/callback/bitbucket
   ```

5. Turn on **This is a private consumer**.
6. Select the permissions **Account: Read**, **Repositories: Write** and **Pull requests: Write**.
7. Save, then select the consumer's name to see its **Key** and **Secret**.

### 2. Give the key and secret to Crewfloor

Run `crewfloor config` to find the settings file, and add:

```sh
BITBUCKET_OAUTH_CLIENT_ID=your-key
BITBUCKET_OAUTH_CLIENT_SECRET=your-secret
```

Wait until no agent is working, then run `crewfloor restart`.

### 3. Connect

1. Open **Settings → Connections** and select **Connect with Bitbucket**. Approve it.
2. Open **Settings → Projects**, open the project's **Settings** and pick the connection under **Code host connection**.

Agents in that project now push as you. To let Crewfloor merge, see [Pull requests](../pull-requests/).

:::caution
The sign-in reaches every repository you can reach. A separate Bitbucket account with access to only the needed repositories is safer.
:::

## Use a token instead

1. In your Atlassian account, open **Security**, select **Create API token with scopes** and choose Bitbucket. Give it read and write access to repositories and pull requests. App passwords no longer work.
2. In Crewfloor, add a connection of the kind **Bitbucket API or access token**, paste it and select **Test**.
3. Pick it under **Code host connection** as above.

Agents then still need their own way to push. The [user guide](https://github.com/oguzalp/crewfloor/blob/main/docs/USER_GUIDE.md#merge-bitbucket-pull-requests) shows how to set that up.

## End the access

**Remove** deletes the sign-in in Crewfloor only. To end it at Bitbucket, delete the consumer there. A sign-in you don't use for three months ends by itself. Select **Reconnect** then.
