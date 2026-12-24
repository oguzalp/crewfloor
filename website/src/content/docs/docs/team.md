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

:::caution
Agents on a runner work with the same rights as the person who started it. Use only agents you trust, and see [Safety and privacy](../safety/).
:::
