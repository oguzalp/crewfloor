---
title: Use it with a team
description: Invite people, choose what they can do, and run Crewfloor on a server.
---

On your own computer, Crewfloor can only be opened from that computer. To share it, run it on a server.

## Put it on a server

The server runs the app. The agents still run on the computers that have your code and your keys, so those never have to be on the server.

You need a server with Docker, a domain name and a PostgreSQL database. Someone who has set up a server before should do this part, with the [deployment guide](https://github.com/oguzalp/crewfloor/blob/main/docs/DEPLOYMENT.md).

Two things are different on a server: every agent needs an API key instead of someone's own sign-in, and you back up the database yourself.

## Invite people

1. Open **Settings → Members** and select **Invite member**.
2. Choose a role and select **Create link**.
3. Copy the link and send it yourself. It works once and for 7 days.

| Role       | Can                                                                                      |
| ---------- | ---------------------------------------------------------------------------------------- |
| **Viewer** | Look at everything except members and the audit log                                      |
| **Member** | Also work with tasks, start agents, answer approvals and chat                            |
| **Admin**  | Also set up agents, projects, connections, budgets and workflows, and read the audit log |
| **Owner**  | Also manage members and backups                                                          |

**Settings → Audit log** shows who changed what.

## Use more computers

A runner is the part that starts agents on a computer. To add another computer, open **Settings → Runners**, select **Add runner** and run the command it shows on that computer. Then choose the runner when you add a project.

1. Copy the command. It works once, for 15 minutes.
2. Run it in a terminal on the other computer. It installs the runner and starts it again after every restart.
3. The window in Crewfloor says when the runner is **online**.
4. The terminal lists the tools that are still missing there, such as the GitHub sign-in, and how to add them.

Your Crewfloor needs an address that starts with `https` and that the other computer can open. Lost the connection to a runner, or moved it to a new computer? Choose **New setup command** in its menu: its projects stay.

You do not have to update a runner: after you update Crewfloor, it updates itself as soon as it has nothing to do.

Keys you pasted under **Connections** work only on the computer they were saved for. On the others, keep the key [in the settings file](../connections/#keep-a-key-in-the-settings-file-instead).

One runner is the default. It also checks trackers and makes backups. **Revoke** cuts a runner off and interrupts what it is doing. **Delete** removes a runner you no longer need; its projects have to move to another runner first, under **Settings → Projects**. Your runs and spend stay.

:::caution
Agents on a runner work with the same rights as the person who started it. Use only agents you trust, and see [Safety and privacy](../safety/).
:::
