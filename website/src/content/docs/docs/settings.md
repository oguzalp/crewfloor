---
title: All settings
description: What each page in Settings is for.
---

| Page                      | What you do there                                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| **Projects**              | [Add a project](../projects/), change how agents work in it and choose [how it merges](../pull-requests/). |
| **Connections**           | [Connect](../connections/) AI accounts, code hosts and trackers.                                           |
| **Trackers**              | [Bring in tasks](../trackers/) and see when each tracker was last checked.                                 |
| **Runtimes**              | See which AI tools Crewfloor found, and how close you are to your plan's limit.                            |
| **Runners**               | [Use more computers](../team/#use-more-computers).                                                         |
| **API tokens**            | [Let other tools](../other-sessions/#let-other-tools-add-tasks) work with Crewfloor.                       |
| **Price book**            | See the prices Crewfloor uses for costs, and add one.                                                      |
| **Policies**              | Set rules for all agents. See below.                                                                       |
| **Notifications**         | [Get notified](../notifications/) in your browser, in Slack or on your phone.                              |
| **Doctor**                | Find agents that [cost more than they need to](../costs/#spend-less).                                      |
| **Voice**                 | [Hear your agents](../voice/).                                                                             |
| **Backup & restore**      | [Back up now](../maintenance/#back-up), or go back to a backup.                                            |
| **Members**               | [Invite people](../team/#invite-people). Only the owner sees this page.                                    |
| **Audit log**             | See who changed what. Admins and the owner see this page.                                                  |
| **Account**               | Change your password and sign out other browsers.                                                          |
| **Storage & diagnostics** | See where data is kept, and lock the workspace.                                                            |

## Policies

| Setting                                  | What it does                                                                                               | At first                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| **Default permissions for new agents**   | What a newly hired agent may do. Agents you already have don't change.                                     | [See Agents](../agents/#change-how-an-agent-works) |
| **Default command rules for new agents** | Commands a new agent may always or never run. See [command rules](../approvals/#rules-for-commands).       | None                                               |
| **Parallel runs**                        | How many runs may work at the same time, from 1 to 16.                                                     | 2                                                  |
| **Warn about quiet runs after**          | Tells you when a run shows [no activity](../notifications/#when-a-run-goes-quiet), after 5 to 240 minutes. | 20 minutes                                         |
| **Batch hold labels**                    | Tasks with these labels are left out when you [run many tasks](../workflow-steps/#run-many-tasks).         | None                                               |
| **Retention**                            | How many days the details of finished runs are kept.                                                       | 30 days                                            |
| **MCP tool search**                      | Whether Claude agents load a tool's description only when they need it. Leave it on **Auto**.              | Auto                                               |

Each agent also has its own **Max parallel runs** under **Runtime and model**. It is 1 at first, so raise it if one agent should do several tasks at once.

## Prices

Crewfloor counts what a run used and multiplies it by the price of the model. If a model has no price, its runs show as unpriced. Open **Price book**, select **Add price** and enter the prices from the provider's website. A new price counts only for runs you start afterwards.
