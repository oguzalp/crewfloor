---
title: Check the result
description: Read what an agent did, ask for changes, and use the work.
---

When an agent finishes, its task moves to **Ready for review**. Only you decide that it is done.

![A finished run: the conversation in the middle, the changed files on the right](../../../../../docs/images/runs.webp)

## Read the run

Open the task and select its run.

| Part             | What it shows                                             |
| ---------------- | --------------------------------------------------------- |
| **Conversation** | The task, what the agent wrote and what it did, in order. |
| **Result**       | At the end: files changed, tests, time and cost.          |
| **Changes**      | The files it changed, line by line, also while it works.  |
| **Details**      | How much it used and what it cost.                        |

The conversation is in the middle. **Changes** and **Details** are tabs beside it, together with **Approvals**. On a phone, switch between **Conversation** and **Changes** at the top.

What the agent did shows as short lines, such as "Read 4 files and ran 2 commands". Select a line to see each step, and a step to see its output. Select an edit to see that file in **Changes**.

In **Changes**, select a file's name to open it. To share what the agent wrote at the end, select **Copy** under its answer.

**Completed** means the agent finished without an error. It does not mean the work is right, so look at the changes and try them.

## Ask for changes

To point at exact places, open a file in the **Changes** tab, select a line number, write a note and select **Save note**. **Send to agent** sends all your notes at once.

For anything else, write what should be different under **Continue this session** and select **Continue in this worktree**. The agent goes on where it stopped.

You can also write while the agent still works: select **Send when this run ends**. The agent gets the message when it is done. If the run fails or you stop it, the message stays with you.

To start over, select **Retry in a new worktree**.

## Files an agent hands you

A report, a draft or an image shows under **Deliverables** on the task. Open it, then select **Approve** or **Request changes**. A new version replaces the old one, and you can still open the old one.

## Use the changes

In a Git project, the agent's changes are in its own copy, not in your folder. Marking a task done does not move them. You can:

- open the folder shown at the top of the run in your editor and commit from there, or
- let agents open a pull request and merge it for you with a [workflow](../workflows/).

## If a run did not finish

| Status             | What it means                                               | What to do                                                                |
| ------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------- |
| **Queued**         | It waits for its turn.                                      | Open it. It says what it waits for.                                       |
| **Needs approval** | It waits for you.                                           | Select the bell.                                                          |
| **Failed**         | It stopped with an error.                                   | Read the error, fix the cause, then retry.                                |
| **Interrupted**    | It was cut off, for example because the computer shut down. | Look at the files before you retry. Crewfloor never repeats it by itself. |
