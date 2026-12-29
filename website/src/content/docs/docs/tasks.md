---
title: Tasks and goals
description: Write tasks agents understand, start them, and group them under goals.
---

Everything you want done is a task on the **Tasks** page. See the tasks as a **Board**, as a **List** you can sort, or by **Goals**; your choice is kept. Click a task's number anywhere to open it. A task moves from **New** to **In progress**, then to **Ready for review**, and you move it to **Done**.

![The task board with tasks in columns](../../../../../docs/images/tasks.webp)

## Write a good task

An agent knows only what you tell it and what it can read in the project. A good task says:

- **What you want at the end.** "The signup form shows an error when the email is missing."
- **How you will check it.** "There is a test for it."
- **What to leave alone.** "Don't change the design."

Keep it to one result. Two small tasks work better than one big one.

## Start a task

Select **Start linked run** on the card, pick an agent and select **Launch agent**. Two runs can work at the same time at first, and the rest wait in line. You can change this in **Settings → Policies**.

There is also a shortcut. In the bar at the bottom of the office, type `@` and an agent's name, then the task: `@Ada fix the login form`.

## Set a priority

A task is **Urgent**, **High**, **Medium**, **Low** or has **No priority**. Click the three small bars on its card, or use the **Priority** column in the list. Higher priorities come first on the page, and they start first when you run a goal or a backlog. A task still waits for the ones it depends on.

## Ask for a plan first

For a big or unclear task, tick **Plan first** when you start it. The agent reads the project and writes a plan. It cannot change files while it plans.

The plan waits for you under the bell:

- **Approve and start**: the agent begins the work.
- **Request changes**: write what should be different. The agent sends a new version.
- **Dismiss**: nothing starts, and the task goes back to **New**.

Plan first is not available for OpenRouter agents or for scheduled work.

## Bring in tasks you already have

If your tasks live in GitHub, Linear, Jira, Asana or Notion, you don't have to copy them. See [Connect a tracker](../trackers/).

## Group tasks under a goal

A goal says why the work matters, and agents see it when they work on its tasks.

1. Open **Goals** and select **New goal**. Give it a title. Its tasks run in the project chosen in the top bar.
2. Select **Add task** in the goal, or open a task and pick the goal.

![The Goals view: a goal with its progress, its tasks and what each task waits for](../../../../../docs/images/goals.webp)

The goal lists its tasks and shows how many of its tasks are done. **Run goal** sends all its open tasks through a [workflow](../workflows/). If the project has no workflow, you choose one agent instead. It does the tasks one by one, and each finished task waits in **Ready for review** until you move it to **Done**.

## Run many tasks in one go

**Run backlog**, under **More actions** (…), takes the tasks you filter, such as everything with one label, and sends them through a workflow. Check the preview first: it lists what will run, in which order, and what is skipped. You can pause or cancel at any time from **Goals**. When a task is done, the next one starts by itself. [Which task comes next](../workflow-steps/#which-task-comes-next) explains the order.

## Change or put away a task

Open a task to edit its title, text and labels. **Depends on** makes it wait for another task when it runs through a workflow.

**Archive** takes a task off the board and keeps its history. The archive button on the **Done** column does this for all finished tasks. **Archived tasks** under **More actions** lists them, and **Restore** brings one back.
