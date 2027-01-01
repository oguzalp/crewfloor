---
title: Connect a tracker
description: Work on tasks from GitHub, Linear, Jira, Asana or Notion.
---

If your tasks already live somewhere else, Crewfloor can bring them in and keep both sides the same. Move a task on the board and it moves in your tracker. When an agent finishes, its answer is added there as a comment.

## 1. Connect your account

Each page shows how to create the key and what to choose: [GitHub](../connect-github/), [Linear](../connect-linear/), [Jira](../connect-jira/), [Asana](../connect-asana/) and [Notion](../connect-notion/).

## 2. Choose what comes in

1. Open **Settings → Trackers** and select **Add tracker**.
2. Pick the tracker and the connection, and give it a name.
3. Pick the repository, team, project or database.
4. Set a filter, for example only issues with the label `crewfloor`. Start narrow. For GitHub you can also take **Every open issue**; on a public repository anyone can open one.
5. Say what the tracker's statuses mean on your board. For GitHub, Crewfloor uses the issue's own status where your repository has one, and a label for blocked. Elsewhere it suggests labels for in progress and review too. Done closes the issue.
6. Look at the preview, then select **Save**.

The tasks appear on the **Tasks** board. Crewfloor checks for changes every 5 minutes. **Sync now** checks at once.

## Bring in one task

Select **Import** on the Tasks screen and paste a link, or search for the task.

If you only ever want tasks you pick yourself, set **Import** to **Only items I pick** when you add the tracker.

## What stays the same on both sides

| You change                   | What happens                                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| A task's status in Crewfloor | It changes in the tracker, if you said which status it is there.                                     |
| Its title, text or labels    | They change in the tracker too. Notion takes only the title.                                         |
| Its priority                 | It stays in Crewfloor. Linear's priority comes in until you change it here.                          |
| Something in the tracker     | It changes in Crewfloor, except for parts you edited here. **Use tracker version** undoes your edit. |
| A comment, on either side    | It appears on the other side after the next check.                                                   |

When a run ends, Crewfloor adds one comment with the answer and the link to the pull request, if there is one.

## If something doesn't arrive

Look at the tracker's row in **Settings → Trackers**. If the last check failed, the reason is there in red. Often a key has expired or may not write. Fix it, then select **Sync now**.

If the tracker refused a change from Crewfloor five times, the row says how many changes were not sent. Fix the cause and select **Retry**.

## Stop using one

**Archive** stops the tracker and keeps its tasks. **Restore** brings it back.

## Get changes within seconds

This works only when Crewfloor runs [on a server](../team/), because the tracker has to be able to reach it. The tracker's row then shows a webhook address, which is where the tracker reports changes.

1. Copy the address from the row.
2. Add a webhook with it in your tracker, for issues and comments.
3. Copy the secret the tracker shows, or make up a long one if it asks for one. Enter the same in Crewfloor under **Set secret**.

After the next change, the row shows the last delivery as **ok**. Where to find the webhook in each tracker is in the [user guide](https://github.com/oguzalp/crewfloor/blob/main/docs/USER_GUIDE.md#get-tracker-changes-in-seconds).
