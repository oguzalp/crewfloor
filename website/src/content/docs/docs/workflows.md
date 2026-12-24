---
title: Workflows
description: Pass a task from one agent to the next, with checks on the way.
---

A workflow is a list of steps that a task goes through. Each step has one agent, and the next one starts when it is done. If you find yourself starting the same agents in the same order, make a workflow.

![A workflow diagram: Develop, Test, Review and Merge, with failed steps going back to Develop](../../../../../docs/images/workflow-steps.webp)

In this example the developer builds the change and the tester tries to break it. If the test or the review fails, the task goes back to the developer. If it passes, the change is merged.

## Make one

1. Open **Workflows** and select **New workflow**.
2. Give it a name and choose the project.
3. Add a step for each part of the work. Choose who does it: one agent, or any agent with a role such as "QA Engineer".
4. Write what the step should do. `{{task.title}}` and `{{task.description}}` are filled in for you, and `{{handoff}}` is what the agent before wrote.
5. Choose where the task goes next. For a check, pick **It reports a status**: on success it goes on, on failed it goes back.
6. Save it and turn it on.

If you would rather draw it, open **Diagram**, then **Edit on canvas**.

## Start it

- **By hand:** open a task and choose the workflow under **Start workflow**.
- **By itself:** give the workflow a trigger, such as "when a task is in review". Crewfloor tells you how many tasks match before you turn it on.
- **For many tasks:** use **Run backlog** or **Run goal** on the Tasks screen.

## When it needs you

A workflow stops and asks you when an agent is stuck, a step crashes, or a task has gone back too often (three times, unless you change it). You find the card in your approvals. **Try again** repeats the step and **Stop workflow** ends it.

## Let it run without you

**Run unattended** tells the agents that nobody is there to answer. They make a sensible choice themselves and write down what they assumed. Anything set to **Ask** is refused instead of waiting, so allow what they need first.

Try the workflow a few times while you watch before you turn this on.

## Merge for you

The last step can be **Merge the pull request**. In the project's settings, choose whether it merges after a passing review or asks you each time. It never merges while a check is red.

There is more you can do, such as steps side by side, test results as a condition, and choices by label. The [full reference](https://github.com/oguzalp/crewfloor/blob/main/docs/USER_GUIDE.md#run-tasks-through-a-workflow) covers it all.
