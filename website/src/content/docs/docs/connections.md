---
title: How connections work
description: Where to connect GitHub, GitLab, Bitbucket, Linear, Jira, Asana and Notion, and which way to choose.
---

A connection lets Crewfloor use an account you have somewhere else. All of them live in **Settings → Connections**.

## What you can connect

| Service                            | What Crewfloor does with it                                   | Easiest way                |
| ---------------------------------- | ------------------------------------------------------------- | -------------------------- |
| [AI accounts](../ai-accounts/)     | Runs your agents                                              | Your own sign-in, or a key |
| [GitHub](../connect-github/)       | Pushes code, opens and merges pull requests, brings in issues | **Create GitHub App**      |
| [GitLab](../connect-gitlab/)       | Pushes code, opens and merges merge requests                  | Sign in with your own app  |
| [Bitbucket](../connect-bitbucket/) | Pushes code, opens and merges pull requests                   | Sign in with your own app  |
| [Linear](../connect-linear/)       | Brings in issues                                              | Paste a key                |
| [Jira](../connect-jira/)           | Brings in issues                                              | Paste a token              |
| [Asana](../connect-asana/)         | Brings in tasks                                               | Paste a token              |
| [Notion](../connect-notion/)       | Brings in pages of a database                                 | Paste a token              |

## Two ways to connect

**Paste a key.** You create a key or token at the service and paste it into Crewfloor. This takes a few minutes and nothing has to be restarted.

1. Open **Settings → Connections** and select **Add connection**.
2. Enter a **Name** and choose the **Kind**.
3. Leave **Key source** on **Paste key**, paste the key into **Secret** and save.
4. Select **Test** on the new row.

**Sign in with your own app.** You register a small app at the service once. After that you select a **Connect with …** button and approve, and Crewfloor renews the sign-in by itself. GitHub has a shortcut that does the registering for you.

## Why do I only see "Create GitHub App"?

The other buttons, such as **Connect with GitLab**, appear only after you have registered an app at that service and given its ID and secret to Crewfloor. Until then Crewfloor has nothing to sign in with, so it hides the button. In this picture, an app for Linear and one for GitLab are set up:

![The Connections page with the buttons Create GitHub App, Connect with Linear, Connect with GitLab and Add connection](../../../../../docs/images/connections.webp)

The steps are the same everywhere:

1. **Register the app** at the service. It asks for a callback address, also called a redirect URL. This is where the service sends you back after you approve. It is below, and on the page of each service.
2. **Find the settings file.** Run `crewfloor config` in a terminal. It shows where the file is.
3. **Add the ID and secret** to that file, each on its own line, using the names from the table below.
4. **Restart.** Wait until no agent is working, then run `crewfloor restart`.
5. **Connect.** Open **Settings → Connections**. The new button is at the top. Select it and approve.

The callback address is always this, with the last word from the table:

```text
http://127.0.0.1:4311/api/v1/oauth/callback/gitlab
```

| Service   | Last word   | Names in the settings file                                      |
| --------- | ----------- | --------------------------------------------------------------- |
| GitLab    | `gitlab`    | `GITLAB_OAUTH_CLIENT_ID` and `GITLAB_OAUTH_CLIENT_SECRET`       |
| Bitbucket | `bitbucket` | `BITBUCKET_OAUTH_CLIENT_ID` and `BITBUCKET_OAUTH_CLIENT_SECRET` |
| Linear    | `linear`    | `LINEAR_OAUTH_CLIENT_ID` and `LINEAR_OAUTH_CLIENT_SECRET`       |
| Jira      | `jira`      | `JIRA_OAUTH_CLIENT_ID` and `JIRA_OAUTH_CLIENT_SECRET`           |
| Asana     | `asana`     | `ASANA_OAUTH_CLIENT_ID` and `ASANA_OAUTH_CLIENT_SECRET`         |
| Notion    | `notion`    | `NOTION_OAUTH_CLIENT_ID` and `NOTION_OAUTH_CLIENT_SECRET`       |

:::note
This address is for Crewfloor on your own computer. If you run it [on a server](../team/), replace `http://127.0.0.1:4311` with the address you open it at. The two must be the same, letter for letter.
:::

## After connecting

A connection does nothing until you use it:

- **For tasks,** pick it when you [add a tracker](../trackers/).
- **For code,** open **Settings → Projects**, open the project's **Settings** and pick it under **Code host connection**.
- **For an agent's model,** pick it under **Runtime and model** when you [edit the agent](../agents/).

## What the row tells you

| It says             | What it means                                                                  |
| ------------------- | ------------------------------------------------------------------------------ |
| **Configured**      | The key is there. **Test** tells you whether the service accepts it.           |
| **Missing**         | The name you entered isn't in the settings file, or you haven't restarted yet. |
| **Re-enter key**    | Crewfloor can no longer read the saved key. Paste it again, or reconnect.      |
| **Not checked yet** | The runner has not reported yet. Check that it is running.                     |

## Keep a key in the settings file instead

If you prefer not to paste a key, choose **Environment variable** as the **Key source** and enter only a name, such as `LINEAR_API_KEY`. Put the line `LINEAR_API_KEY=your-key` in the settings file and run `crewfloor restart`.

## Change or remove one

**Edit** lets you paste a new key. **Reconnect** signs in again. **Remove** deletes the connection, but not while an active agent uses it. Some services keep the access open on their side, and the page of each service says how to end it there.
