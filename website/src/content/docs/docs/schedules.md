---
title: Schedules
description: Run work at a set time, once or again and again.
---

Use a schedule for work that comes back, such as a summary every Monday, or a job you want to run tonight.

![The calendar with a week of runs](../../../../../docs/images/calendar.webp)

## Add one

1. Open **Calendar** and select **New schedule**.
2. Give it a name and choose **Recurring cron** or **One-time**.
3. For a one-time job, pick the date. For a repeating one, enter the pattern and your time zone.
4. Fill in the project and what the agent should do, then select **Save**.
5. Check **Next execution** in the list to see that the time is right.

Repeating jobs use a short code called cron. These cover most cases:

| Enter         | It runs                          |
| ------------- | -------------------------------- |
| `0 9 * * *`   | Every day at 09:00               |
| `0 9 * * 1-5` | Every weekday at 09:00           |
| `0 10 * * 1`  | Every Monday at 10:00            |
| `0 8 1 * *`   | On the 1st of the month at 08:00 |

## Start it when something happens

Another program can start a schedule by sending it a message, such as a failed deploy or a new error in Sentry.

1. In **New schedule**, choose **When a message arrives**. For a repeating one, tick **A message can start it too (webhook)**.
2. Choose how the sender proves itself. **Secret in a header** fits scripts. **Signature** fits GitHub and Sentry.
3. Add the parts of the message the agent should see. **Pick from an example message** helps you find them.
4. Under **Start only when**, say which messages count. Without this, a test message starts a run too.
5. Choose an agent and select **Save**. Copy the **Address** and the **Secret** into the other program. The secret is shown only once.

**Last messages** in the same window shows what came of each message. Open it again with **Webhook** on the schedule's row.

- The text of a message comes from outside, so the agent asks before it runs commands, uses the network or your apps, or pushes. It cannot merge.
- At most 20 runs start in 24 hours, unless you change the number.
- Programs on your own computer can use the address right away. Messages from the internet need a tunnel, a safe way in from outside. The [deployment guide](https://github.com/oguzalp/crewfloor/blob/main/docs/DEPLOYMENT.md#webhooks-on-a-local-install) shows how.

## Good to know

- Your computer must be on, with Crewfloor running. If it was off, only the last missed time runs when it is back.
- To decide each time, choose **Routine for an agent** and turn on **Ask me before each run**.
- **Pause** holds a schedule. It does not stop a run that has already started.
- If Crewfloor turned a schedule off, the row says why. Fix that, then select **Enable**.
