---
title: Connect Asana
description: Bring in Asana tasks with a token, or sign in with your own app.
---

With Asana connected, the tasks of a project appear on your board, and both sides stay the same.

## Paste a token

1. Open [Asana's developer console](https://app.asana.com/0/my-apps) and create a personal access token.
2. In Crewfloor, open **Settings → Connections** and select **Add connection**.
3. Choose **Asana personal access token**, paste it into **Secret** and save.
4. Select **Test**.

## Or sign in with your own app

:::note
Asana's own guide asks for an address that starts with `https`. If it doesn't accept the address of Crewfloor on your computer, use a token. The app is mainly useful when Crewfloor runs [on a server](../team/).
:::

1. In the developer console, select **Create new app**.
2. Under **OAuth**, add this redirect URL, with your server's address in front if you use one:

   ```text
   http://127.0.0.1:4311/api/v1/oauth/callback/asana
   ```

3. Under **Permission scopes**, select `tasks:read`, `tasks:write`, `stories:read`, `stories:write`, `projects:read`, `tags:read`, `tags:write`, `workspaces:read`, `workspaces.typeahead:read` and `users:read`. Leave **Full permissions** off.
4. Under **Manage distribution**, make sure that your workspace may use the app.
5. Run `crewfloor config` to find Crewfloor's settings file, and add the app's ID and secret:

   ```sh
   ASANA_OAUTH_CLIENT_ID=your-client-id
   ASANA_OAUTH_CLIENT_SECRET=your-client-secret
   ```

6. Wait until no agent is working, then run `crewfloor restart`.
7. In **Settings → Connections**, select **Connect with Asana** and approve.

## Bring in tasks

1. Open **Settings → Trackers**, select **Add tracker** and choose **Asana**.
2. Pick the connection and the project.
3. Choose a section or a tag if you want only some tasks.
4. Say what each section means on your board, for example that the section "Doing" is **In progress**. Tasks in a section you leave out count as **New**.
5. Look at the preview and select **Save**.

A task you complete in Asana is done in Crewfloor, and the other way round. Asana's tags become labels.

## End the access

**Remove** also ends the app's access at Asana. A token you delete in the developer console yourself.
