---
title: Workflows
description: Pass a task from one agent to the next, with checks on the way.
---

A workflow is a list of steps that a task goes through. Each step has one agent, and the next one starts when it is done. If you find yourself starting the same agents in the same order, make a workflow.

![A workflow diagram: Develop, Test, Review and Merge, with failed steps going back to Develop](../../../../../docs/images/workflow-steps.webp)

In this example the developer builds the change and the tester tries to break it. If the test or the review fails, the task goes back to the developer. If it passes, the change is merged.

## Make one

1. Open **Workflows** and select **New workflow**.
2. Give it a name. It works in the project chosen in the top bar.
3. Add a step for each part of the work. Choose who does it: one agent, or any agent with a role such as "QA Engineer".
4. Write what the step should do. `{{task.title}}` and `{{task.description}}` are filled in for you, and `{{handoff}}` is what the agent before wrote.
5. Choose where the task goes next. For a check, pick **It reports a status**: on success it goes on, on failed it goes back.
6. Save it and turn it on.

If you would rather draw it, open **Diagram**, then **Edit on canvas**.

## Start it

- **By hand:** open a task and choose the workflow under **Start workflow**.
- **By itself:** give the workflow a trigger, such as "when a task is in progress". See below.
- **For many tasks:** use [**Run backlog**](../workflow-steps/#run-many-tasks) or [**Run goal**](../tasks/#group-tasks-under-a-goal) on the Tasks screen.

## Start it by itself

In the workflow, choose a status under **Trigger: task status**. Every task that gets this status then starts the workflow, as long as the workflow is on.

- **On the board**, it starts a few seconds after you move the task.
- **In your tracker**, it starts after the next check, which is every 5 minutes unless you changed it.
- **Trigger: task source** limits it to the tasks of one tracker.

Good to know before you turn it on:

- Tasks that already have the status start too. Crewfloor tells you how many match.
- It starts only once for each task. To repeat it, select **Run again** under **Finished** on the workflow's page.
- It skips a task that an agent is already working on.
- The agents always work in the workflow's own project. If your board has tasks for several projects, choose a task source, or a task may end up in the wrong one.
- When a task is done, the workflow does not look for the next one. For that, use [**Run backlog**](../workflow-steps/#run-many-tasks).
- If the last step merges and the project's **Merge policy** is **Merge after a passing review**, the work is merged without asking you. Choose [**Ask me before merging**](../pull-requests/#let-crewfloor-merge) to decide yourself.

## Follow its tasks

**Workflows** shows the tasks each workflow is working on now, those that need you first. The number on a step says how many tasks are there; select the step to see only those.

Finished tasks are one line, so the page stays short. **Show finished** lists them: search by name, filter by result or time, and select **Show path** to see the way a task took.

## When it needs you

A workflow stops and asks you when an agent is stuck, a step crashes, or a task has gone back too often (three times, unless you change it). You find the card in your approvals. **Try again** repeats the step and **Stop workflow** ends it.

## Let it run without you

**Run unattended** tells the agents that nobody is there to answer. They make a sensible choice themselves and write down what they assumed. Anything set to **Ask** is refused instead of waiting, so allow what they need first.

Try the workflow a few times while you watch before you turn this on.

## Merge for you

The last step can be **Merge the pull request**. [Pull requests](../pull-requests/) shows how to set that up.

There is more you can do, such as steps side by side, test results as a condition, and choices by label. See [Workflow steps in detail](../workflow-steps/).
