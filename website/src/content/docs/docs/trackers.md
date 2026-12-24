---
title: Connect a tracker
description: Work on tasks from GitHub, Linear, Jira, Asana or Notion.
---

If your tasks already live somewhere else, Crewfloor can bring them in and keep both sides the same. Move a task on the board and it moves in your tracker. When an agent finishes, its answer is added there as a comment.

## 1. Add the connection

Create a key in your tracker, then add it in **Settings → Connections** with **Add connection**.

| Tracker       | Where to create the key                                                                                                      |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| GitHub Issues | [Fine-grained token](https://github.com/settings/personal-access-tokens) for the repository, with **Issues: Read and write** |
| Linear        | A personal API key in your Linear account settings                                                                           |
| Jira Cloud    | An API token at id.atlassian.com, under **Security**                                                                         |
| Asana         | A personal access token in Asana's developer console                                                                         |
| Notion        | An internal integration. Then open your database in Notion and add the integration under **Connections**                     |

Select **Test** on the new row to check it. Jira can only be tested after the next step.

For GitHub you can also select **Create GitHub App**, which sets up everything for you. Linear, Jira, Asana and Notion can also sign in without a key, but you have to [register an app](https://github.com/oguzalp/crewfloor/blob/main/docs/USER_GUIDE.md#import-linear-issues) with them first.

## 2. Choose what comes in

1. Open **Settings → Trackers** and select **Add tracker**.
2. Pick the connection, then the repository, team, project or database.
3. Set a filter, for example only issues with the label `crewfloor`. Start narrow.
4. Say what the tracker's statuses mean on your board.
5. Look at the preview, then select **Save**.

The tasks appear on the **Tasks** board. Crewfloor checks for changes every 5 minutes. **Sync now** checks at once.

## Bring in one task

Select **Import** on the Tasks screen and paste a link, or search for the task.

## If something doesn't arrive

Look at the tracker's row in **Settings → Trackers**. If the last check failed, the reason is there in red. Often a key has expired or may not write. Fix it, then select **Sync now**.
