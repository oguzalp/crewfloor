---
title: Your first task
description: Add a project, hire an agent and get your first result.
---

This takes about ten minutes. You ask an agent to look at a project and explain it. The agent does not change anything, so it is a safe way to start.

## 1. Add a project

A project is a folder that agents work in.

1. Open **Settings** and select **Add project**.
2. Choose **Existing folder** and enter a name and the full path of a folder, for example `/Users/you/Projects/my-app`.
3. Select **Save**.

The folder must be inside `Projects` in your home folder, unless you [changed the allowed folders](../projects/#folders-crewfloor-may-use).

No project yet? Choose **New project** instead, give it a name and say what you want to achieve. Any kind of work fits, not only software.

![The Add a project window with a name and a goal filled in](../../../../../docs/images/add-project.webp)

## 2. Hire an agent

1. Open **Agents** and select **Hire from a template**.
2. Keep **Developer** and give the agent a name.
3. Select **Hire agent**.

![The Hire from a template window](../../../../../docs/images/hire-agent.webp)

The Developer template uses Claude. If you use another provider, select the agent, choose **Edit** and change its runtime and model.

## 3. Write the task

1. Open **Tasks** and select **New task**.
2. Give it a title, for example "Explain how this project starts".
3. Say what you want to get back, and what the agent should leave alone.
4. Select **Save**.

![The New task window with an example filled in](../../../../../docs/images/new-task.webp)

## 4. Start it

1. On the task's card, select **Start linked run**.
2. Pick your agent. The run works in the project chosen in the top bar; with **All projects**, pick the project here.
3. Select **Launch agent**.

Open **Office** to see your agent at its desk. The badge above it changes as it works.

## 5. Answer if it asks

A new agent asks before it runs a command. When it does, the bell at the top shows a dot.

1. Select the bell.
2. Read what the agent wants to do.
3. Select **Approve** or **Reject**.

![A request from an agent to run a command, with Reject and Approve](../../../../../docs/images/approval.webp)

Not sure? Reject it. The agent is told no and looks for another way.

## 6. Read the result

When the run is finished, the task moves to **Ready for review**. Open the task and then its run to read the answer. If you are happy with it, set the task to **Done**.

That's the whole loop: write a task, start it, answer questions, check the result.

## What next

- [Write tasks that agents understand](../tasks/#write-a-good-task).
- [Let the CEO plan the work](../ceo-and-chat/).
- [Decide what agents may do without asking](../approvals/#stop-being-asked-about-the-same-thing).
