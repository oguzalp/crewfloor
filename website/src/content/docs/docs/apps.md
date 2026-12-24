---
title: Give agents apps
description: Let agents use Gmail, Google Drive, Google Calendar and monday.com while they work.
---

Agents can use some of your apps while they work, for example to find an answer in your mail. You choose which agents may use each app.

These apps don't put tasks on your board. For that, [connect a tracker](../trackers/).

:::note
**Add app** is newer than version 1.2.0. If the screen is called **MCP** and has no such button, run `crewfloor update` when a newer version is out.
:::

## Add Gmail, Google Drive or Google Calendar

Google asks you to create a client first. This is your own key for signing in, and you create it only once for all three apps.

1. Open **Apps (MCP)** and select **Add app**, then **Add** next to the app. The window has a link for each of the next steps.
2. **Turn on the app in Google Cloud.** Pick a project or create one, and use the same one in every step.
3. **Say who may sign in.** With Google Workspace, choose **Internal**. With a personal account, choose **External** and add your address under **Test users**.
4. **Create the client.** Choose the type **Web application** and add the callback address the window shows under **Authorized redirect URIs**. If Google offers **Use this client for an AI-powered agent**, tick it.
5. **Paste its ID and secret** into the window.
6. Leave **Allow changes** off if the agent should only read. Select **Connect with Google** and approve.

For the next Google app, you only turn it on in Google Cloud and connect.

:::note
With a personal account, Google ends each sign-in after 7 days while your Google Cloud app is in **Testing**. Select **Reconnect** then.
:::

## Add monday.com

1. In monday.com, select your picture, then **Developers → API token → Show**. Copy the token.
2. In Crewfloor, open **Apps (MCP)**, select **Add app** and add monday.com.
3. Paste the token.

Agents can do everything this token can. Allow only the tools they need in the next step.

## Choose who may use it

Nobody can use an app until you say so.

1. Wait until the dot on the app's row is green. **Check** tries again.
2. Select **Access** and choose departments or agents. You can also allow only some of the tools.
3. Give the agent a task: "Find this week's invoices in my mail and list the amounts."

## What agents can do

| App             | At first                    | With **Allow changes**           |
| --------------- | --------------------------- | -------------------------------- |
| Gmail           | Read mail                   | Also write drafts and set labels |
| Google Drive    | Read files                  | Also create files and edit those |
| Google Calendar | Read events                 | Also create and change events    |
| monday.com      | Everything the token can do | There is no such choice          |

Agents can't send mail or share files. To change what a Google app allows, open it, change **Allow changes** and select **Reconnect**.

:::caution
A mail or a file can contain text that tries to give your agent orders. Give an agent only the apps it needs, and leave **Allow changes** off unless it has to change something. See [Safety and privacy](../safety/).
:::

What you paste is encrypted before it leaves your browser. The agent never sees the key.

## If it doesn't work

| It says                       | Do this                                                            |
| ----------------------------- | ------------------------------------------------------------------ |
| **Not connected**             | The sign-in was not finished. Open the app and select **Connect**. |
| **Connect again**             | Crewfloor can no longer read the sign-in. Connect once more.       |
| A run fails and names the app | The sign-in has ended. Select **Reconnect**, then retry the run.   |

## Remove an app

Select its name, then **Remove**. When you remove your last Google app, Crewfloor also ends the access at Google. You can end it yourself in [your Google Account](https://myaccount.google.com/connections).

For any other app, see [Tools from other apps](../skills-and-tools/#tools-from-other-apps).
