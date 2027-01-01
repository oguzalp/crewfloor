---
title: Workflow steps in detail
description: Choices, steps side by side, test results, drawing a workflow and running many tasks.
---

Read [Workflows](../workflows/) first. This page is about what you can do beyond a simple list of steps.

## What a step can be

Choose it under **Runs on**.

| Choice                                | What it does                                            |
| ------------------------------------- | ------------------------------------------------------- |
| **Any agent with a role**             | Picks a free agent with that role, such as "Developer". |
| **A fixed agent**                     | Always uses the same agent.                             |
| **Run branches in parallel**          | Lets 2 to 5 agents work at the same time.               |
| **Branch on a label (no agent)**      | Chooses the way by a label on the task.                 |
| **Open the pull request (no agent)**  | [Opens the pull request](../pull-requests/).            |
| **Merge the pull request (no agent)** | [Merges the work](../pull-requests/).                   |

## Where a task goes next

Under **When the step ends**, choose one:

- **It completes:** the task always goes on to the step you choose.
- **It reports a status:** the agent says how it went, and you choose a way for each answer.

| Status      | What the agent means                   | A good next step                  |
| ----------- | -------------------------------------- | --------------------------------- |
| **success** | The work is done, or the check passed. | The next step                     |
| **failed**  | The work is not good enough.           | **Back to** the step that made it |
| **blocked** | It needs something only you have.      | **Escalate to me**                |

**Escalate to me** stops and puts a card in your approvals. **End the workflow** marks the task as done.

The **Loop limit** says how often a task may go back before the workflow stops and asks you. It is 3 at first. The **Hand-off limit** does the same for all steps together. Leave it empty and Crewfloor works it out from the steps and the loop limit. If you set a number that is too low for the workflow, the editor tells you.

## Checks side by side

If a test and a security check don't need each other, run them at the same time.

1. Add a step and choose **Run branches in parallel**.
2. Give each branch a name, an agent or role, and its own prompt.
3. Choose **It reports a status**. If one branch fails, the whole step fails.

The step ends when all branches are done, and the next one gets all their findings. Branches should only check things. Crewfloor doesn't let them edit files.

## A different way for some tasks

Choose **Branch on a label (no agent)** and enter a label under **Task has the label**. Then choose where the task goes **If it has it** and **If not**. For example, tasks labeled `needs-design` go to the designer first, and all others go straight to the developer.

## Stop for you

A step can wait for your yes:

- **Ask for approval before this step** waits before it starts.
- **Ask me before going on when the step reports** waits afterwards, but only if the agent mentions warnings, assumptions or open questions, or hands you files.

## Ask for passing tests

**Require reported tests to pass before going on** looks at the test results the agent reports. You can also ask for a minimum coverage. These are the agent's own numbers. For an independent check, also use **Required checks** when you [merge](../pull-requests/).

## Draw it

Select **Diagram** on a workflow to see it as a picture. While tasks run, you see which step each one is at. Select **Edit on canvas** to change it:

- Click a step type in the palette to add it after the selected step, or drag it to a place.
- Drag from one of a step's small labels, such as **success**, to the step that comes next.
- Click a step to change it. Press Delete to remove it.
- **Undo** takes back a change. Nothing counts until you select **Save**.

You can't change a workflow while a task is running through it.

## Send a pull request back

On GitHub, the merge step can return work instead of stopping. Open the step and set **If the pull request needs work** to **Back to** your developer. A failed check, an open review comment or a conflict then goes to the agent, together with the details. After the fix, the task passes your other steps again.

Only comments from people with write access count, and from bots you name in the project's settings. You can also select **Send back** on the merge card yourself.

## Tasks that wait for each other

Open a task and add another one under **Depends on**. Its workflow starts when the other is done. For issues from GitHub, write `Depends on #12` in the issue. Linear's "blocked by" works too.

## Run many tasks

**Run backlog** on the Tasks screen sends many tasks through one workflow.

1. Choose the tasks: all of them, or only those from one tracker, milestone or label.
2. Choose the workflow and how many may run at once.
3. **Stop after** limits how many it takes. **Hold labels** leaves out tasks with those labels.
4. Select **Preview**, read the list, then **Start**.

With **Keep picking up new tasks that match**, it stays open and takes new tasks as they arrive. Put a label on an issue, and it gets done. Only **Cancel batch** ends it.

### Which task comes next

1. A task that depends on another one waits until that one is done.
2. A higher priority goes first: Urgent, High, Medium, Low, then No priority. You can change it while the tasks run, and the next free slot follows it.
3. With the same priority, tasks from GitHub, Jira and Asana go by their number in the tracker, lowest first. That is usually the oldest.
4. Tasks from Linear and Notion, and those you made in Crewfloor, follow in the order they came in.

Linear's priority comes in with the issue. For other trackers, [set it in Crewfloor](../tasks/#set-a-priority).

Crewfloor doesn't rewrite your tasks before it starts. If some need more detail first, add a step that writes it and [choose the way by a label](#a-different-way-for-some-tasks).

Tasks that are done, or already went through this workflow, are skipped. The preview shows them with the reason.

### When it stops

It pauses by itself and asks you when two tasks got stuck or a budget is used up.
