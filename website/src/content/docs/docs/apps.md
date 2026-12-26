---
title: Give agents apps
description: Let agents use Gmail, Google Drive, Google Calendar, Salesforce, Slack and monday.com while they work.
---

Agents can use some of your apps while they work, for example to find an answer in your mail. You choose which agents may use each app.

These apps don't put tasks on your board. For that, [connect a tracker](../trackers/).

:::note
**Add app** needs version 1.3.0 or newer. If the screen is called **MCP** and has no such button, run `crewfloor update`.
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

## Add Salesforce

Agents can look up records in Salesforce with your rights: they see what your user may see. You need to be an admin of the org, and the org has to be Enterprise Edition or above, or a Developer Edition.

:::caution
Salesforce charges a production org for these calls by usage. It doesn't charge a sandbox, so try one first.
:::

1. Open **Apps (MCP)**, select **Add app** and add Salesforce. Under **Org**, choose **Production or Developer Edition** or **Sandbox or scratch org**.
2. **Choose the servers.** Tick what agents may use, then activate the same servers in Salesforce Setup under **MCP Servers**. See [Salesforce servers](#salesforce-servers).
3. **Get access to the Headless Toolkit.** In Setup, open **Permission Sets → Manage Headless Toolkit** and assign it to yourself.
4. **Register Crewfloor.** Open **Headless Toolkit** from the App Launcher and select **Start Registration**. Name the agent, and choose **On a user's local machine** if Crewfloor runs on your own computer. Keep **With Salesforce (OAuth)** and enter the callback address the window shows as the **Redirect URL**. The permission set and the scope are optional: they limit who may use the agent and which objects it reaches.
5. **Copy the key.** Under **Agent Identity**, open the agent, then **Authentication → Consumer Key & Secret → View in Setup**. Paste the key into Crewfloor, and the secret if your org requires one.
6. Select **Connect with Salesforce** and approve.

You can't create an External Client App for this by hand any more: Salesforce makes one when you register the agent.

A new agent can take 30 minutes to work, so if the sign-in fails, wait and try again.

### Salesforce servers

| Server                | What agents can do                                                                                                                                        |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **SObject Reads**     | Look up records                                                                                                                                           |
| **SObject Mutations** | Also create and update records                                                                                                                            |
| **SObject All**       | Also delete records                                                                                                                                       |
| **Salesforce**        | Work with Setup, users, metadata and Apex. Its `dispatch` tool can change the org itself; leave that tool off under **Access** if agents should only look |

For any other server, paste its URL from Salesforce Setup under **Another server**, or enter its name, for example `custom/my_server`. If your org only allows sign-ins through its My Domain address, paste a URL that contains it (`…/v1/d/acme/…`): Crewfloor then signs in there.

Each server gets its own line and its own **Access**, and the servers of one org share one sign-in. To add one later, select **Add app** again and pick your org under **Org**. You don't need the key again. For a second org, choose its kind there instead.

:::note
In version 1.3.1 and older, the window has one **Server** field and an **Allow changes** box instead of the list. There, add Salesforce once for each server, and enter its name, for example `platform/headless`. Those versions can't sign in through My Domain.
:::

## Add Slack

Agents work as you: they see the channels and messages you see. If they may send messages, those appear under your name. You create a small Slack app of your own, and your workspace may ask an admin to approve it.

1. Open **Apps (MCP)**, select **Add app** and add Slack. Leave **Allow changes** off if agents should only read.
2. **Create the Slack app.** Open the link, choose **From a manifest** and pick your workspace. Replace the JSON with the text the window shows; **Copy** takes all of it. In version 1.3.0, Slack refuses that text because the bot user has no permission: run `crewfloor update`, or add `"bot":["users:read"],` right after `"scopes":{`.
3. **Paste its ID and secret.** In the Slack app's settings, open **Basic Information → App Credentials** and copy both into Crewfloor.
4. Select **Connect with Slack** and approve.

To allow changes later, first add `chat:write`, `reactions:write` and `canvases:write` in your Slack app, under **OAuth & Permissions → User Token Scopes**. To take them away again, remove the app from Slack, then connect again.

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

| App             | At first                    | With **Allow changes**                      |
| --------------- | --------------------------- | ------------------------------------------- |
| Gmail           | Read mail                   | Also write drafts and set labels            |
| Google Drive    | Read files                  | Also create files and edit those            |
| Google Calendar | Read events                 | Also create and change events               |
| Salesforce      | Find and read records       | Also create, change and delete records      |
| Slack           | Search and read messages    | Also send messages, react and edit canvases |
| monday.com      | Everything the token can do | There is no such choice                     |

Agents can't send mail or share files from Google. To change what any of these except monday.com allows, open it, change **Allow changes** and select **Reconnect**.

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
