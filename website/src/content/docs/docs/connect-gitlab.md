---
title: Connect GitLab
description: Sign in to gitlab.com or your own GitLab server so agents can open merge requests.
---

With GitLab connected, agents can push code and open merge requests, and a workflow can merge them. This works with gitlab.com and with your own GitLab server. Issues from GitLab can't be brought in as tasks yet.

## Sign in with your own app

### 1. Register the app in GitLab

1. Select your avatar, then **Edit profile**.
2. In the left sidebar, open **Access → Applications** and select **Add new application**.
3. Enter a name, such as `Crewfloor`.
4. Enter this as the **Redirect URI**:

   ```text
   http://127.0.0.1:4311/api/v1/oauth/callback/gitlab
   ```

5. Leave **Confidential** on and select the scopes **api** and **write_repository**.
6. Save. GitLab shows an **Application ID** and a **Secret**. Keep the page open.

### 2. Give the ID and secret to Crewfloor

Run `crewfloor config` to find the settings file, and add:

```sh
GITLAB_OAUTH_CLIENT_ID=your-application-id
GITLAB_OAUTH_CLIENT_SECRET=your-secret
```

For your own GitLab server, add its address too:

```sh
GITLAB_OAUTH_BASE_URL=https://gitlab.example.com
```

Wait until no agent is working, then run `crewfloor restart`.

### 3. Connect

1. Open **Settings → Connections** and select **Connect with GitLab**. Approve it in GitLab.
2. Open **Settings → Projects**, open the project's **Settings** and pick the connection under **Code host connection**.

Agents in that project now push and open merge requests as you. To let Crewfloor merge them, see [Pull requests](../pull-requests/).

:::caution
This sign-in reaches every project you can reach, because GitLab can't limit it to one. To be safer, sign in with a separate GitLab account that is a member of only the projects your agents need.
:::

## Use a token instead

A token lets Crewfloor merge, but agents then need their own way to push.

1. In your GitLab project, create an access token with the role **Developer** or higher and the scope **api**.
2. In Crewfloor, add a connection of the kind **GitLab access token** and paste it. For your own server, enter its address under **GitLab URL**.
3. Select **Test**, then pick it under **Code host connection** as above.
4. So that agents can push, also add `GITLAB_TOKEN=your-token` to the settings file and restart. For your own server, add `GITLAB_HOST` with its name.

## End the access

**Remove** in Crewfloor also ends the sign-in at GitLab. A token you delete in GitLab yourself.
