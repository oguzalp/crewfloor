---
title: Connect Linear
description: Bring in Linear issues with a key, or sign in with your own app.
---

With Linear connected, the issues of a project become tasks, and both sides stay the same.

## Paste a key

1. In Linear, open **Settings**, find the API keys of your own account and create a personal key.
2. In Crewfloor, open **Settings → Connections** and select **Add connection**.
3. Choose **Linear API key**, paste the key into **Secret** and save.
4. Select **Test**.

Changes that Crewfloor makes in Linear show under your name.

## Or sign in with your own app

Choose this if changes should show as the app and not as you.

1. Open [Linear's page for a new application](https://linear.app/settings/api/applications/new) and give it a name. Changes show under that name.
2. Enter this as the callback URL:

   ```text
   http://127.0.0.1:4311/api/v1/oauth/callback/linear
   ```

3. Run `crewfloor config` to find the settings file, and add the app's ID and secret:

   ```sh
   LINEAR_OAUTH_CLIENT_ID=your-client-id
   LINEAR_OAUTH_CLIENT_SECRET=your-client-secret
   ```

4. Wait until no agent is working, then run `crewfloor restart`.
5. In **Settings → Connections**, select **Connect with Linear** and approve.

## Bring in issues

1. Open **Settings → Trackers**, select **Add tracker** and choose **Linear**.
2. Pick the connection, the team and the project.
3. Choose filters if you like. You can ask for certain labels, and leave out issues with labels such as `on-hold` or in states such as Backlog.
4. Under status mapping, pick a Linear state for **Review** and **Blocked**. Linear has no such type of its own, so without a choice these tasks go back to **In progress** at the next sync.
5. Look at the preview and select **Save**.

:::caution
Pick a state for **In progress** too if a workflow [starts by itself](../workflows/#start-it-by-itself) on it. Then only that state starts the workflow. Other started states, such as your own "In Testing", just show as **In progress**. Without a choice, each of them starts it.
:::

[Connect a tracker](../trackers/) explains what stays the same on both sides.

## End the access

**Remove** also ends the app's access at Linear. A key you delete in Linear yourself.
