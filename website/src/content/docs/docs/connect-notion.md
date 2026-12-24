---
title: Connect Notion
description: Bring in the pages of a Notion database as tasks.
---

With Notion connected, each page of a database becomes a task, and its status stays the same on both sides.

## Paste a token

You have to be an owner of the Notion workspace for the first step.

1. Open [Notion's developer portal](https://app.notion.com/developers/connections), select **New connection** and choose **API token** as the authentication method. Older versions of Notion call this an internal integration.
2. Open its **Configuration** tab. Allow it to read content, update content, and read and insert comments. Copy the token.
3. Give it your database: open the database in Notion, select **•••** at the top right, then **Connections**, and add the connection you made.
4. In Crewfloor, open **Settings → Connections**, select **Add connection** and choose **Notion integration token**. Paste the token into **Secret** and save.
5. Select **Test**.

If your database doesn't show up later, step 3 is what is missing.

## Or sign in with your own app

:::note
Notion may not accept an address that starts with `http://127.0.0.1`. If so, use a token. The app is mainly useful when Crewfloor runs [on a server](../team/) with an `https` address.
:::

1. In the developer portal, select **New connection**. Choose **OAuth** as the authentication method and **Any workspace** under **Installable in**.
2. Enter this as the redirect URI, with your server's address in front if you use one:

   ```text
   http://127.0.0.1:4311/api/v1/oauth/callback/notion
   ```

3. Create it and open its **Configuration** tab. Allow the same things as above, and keep the page open for the ID and secret.
4. Run `crewfloor config` to find Crewfloor's settings file, and add the ID and secret:

   ```sh
   NOTION_OAUTH_CLIENT_ID=your-client-id
   NOTION_OAUTH_CLIENT_SECRET=your-client-secret
   ```

5. Wait until no agent is working, then run `crewfloor restart`.
6. In **Settings → Connections**, select **Connect with Notion**. Notion asks which pages to share. Include your database.

## Bring in pages

1. Open **Settings → Trackers**, select **Add tracker** and choose **Notion**.
2. Pick the connection and the database.
3. Enter the name of the property that holds the status. It is `Status` unless you named it differently.
4. If you want only some pages, enter a filter property and its value.
5. Say what each status means on your board, look at the preview and select **Save**.

The text of the page becomes the task's description. Pictures are left out. Crewfloor changes only the status and the title of a page and adds comments. It never rewrites the text.

## End the access

If you signed in with an app, **Remove** in Crewfloor also ends its access at Notion. If you pasted a token, delete the connection in Notion's developer portal too.
