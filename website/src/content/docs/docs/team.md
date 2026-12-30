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

1. Install Git and the AI tools, such as Claude Code, on the other computer.
2. Copy the token when Crewfloor shows it. You can't see it again.
3. Run the command there from a [clone of Crewfloor](https://github.com/oguzalp/crewfloor#from-a-clone). The address in it has to start with `https`.
4. The runner's row says **online** after a few seconds.

Keys you pasted under **Connections** work only on the computer they were saved for. On the others, keep the key [in the settings file](../connections/#keep-a-key-in-the-settings-file-instead).

One runner is the default. It also checks trackers and makes backups. **Revoke** cuts a runner off and interrupts what it is doing. **Delete** removes a runner you no longer need; its projects have to move to another runner first, under **Settings → Projects**. Your runs and spend stay.

:::caution
Agents on a runner work with the same rights as the person who started it. Use only agents you trust, and see [Safety and privacy](../safety/).
:::
