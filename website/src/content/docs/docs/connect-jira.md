---
title: Connect Jira
description: Bring in Jira Cloud issues with a token, or sign in with your own app.
---

With Jira connected, the issues of a project become tasks, and both sides stay the same. This works with Jira Cloud, where your address ends in `.atlassian.net`.

## Paste a token

1. Open [your Atlassian account's API tokens](https://id.atlassian.com/manage-profile/security/api-tokens) and create one.
2. In Crewfloor, open **Settings → Connections** and select **Add connection**.
3. Choose **Jira API token**, paste it into **Secret** and save.

**Test** works only after the next part, because Crewfloor learns there which Jira is yours.

## Or sign in with your own app

With this way Crewfloor renews the sign-in by itself and doesn't need your email address.

:::note
Atlassian may refuse an address that starts with `http://`, such as the one of Crewfloor on your computer. If so, use a token.
:::

1. Open the [Atlassian developer console](https://developer.atlassian.com/console/myapps/), select **Create** and then **OAuth 2.0 integration**.
2. Under **Permissions**, add the **Jira API** with the scopes `read:jira-work`, `write:jira-work` and `read:jira-user`.
3. Under **Authorization**, configure **OAuth 2.0 (3LO)** and enter this as the callback URL:

   ```text
   http://127.0.0.1:4311/api/v1/oauth/callback/jira
   ```

4. Under **Settings**, copy the client ID and secret. Run `crewfloor config` to find Crewfloor's settings file, and add them:

   ```sh
   JIRA_OAUTH_CLIENT_ID=your-client-id
   JIRA_OAUTH_CLIENT_SECRET=your-secret
   ```

5. Wait until no agent is working, then run `crewfloor restart`.
6. In **Settings → Connections**, select **Connect with Jira**, pick your site and approve.

A new Atlassian app is private, so only you can sign in with it. If a colleague should too, turn on sharing under **Distribution** in the developer console.

## Bring in issues

1. Open **Settings → Trackers**, select **Add tracker** and choose **Jira**.
2. Pick the connection. With a token, also enter your site, such as `acme.atlassian.net`, and the email address of the account the token belongs to.
3. Pick the project. Add labels or statuses if you want only some issues.
4. Check the status mapping. A Jira status that means review, such as **In Review**, has to be set to **Review** by you.
5. Look at the preview and select **Save**.

When you move a task, Crewfloor uses the steps your Jira allows. If Jira refuses, for example because a field must be filled in, the reason shows on the tracker's row.

## End the access

Remove the connection in Crewfloor. If you signed in with an app, also remove it under **Connected apps** in your Atlassian account. A sign-in you don't use for 90 days ends by itself. Select **Reconnect** then.
