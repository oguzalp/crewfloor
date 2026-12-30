---
title: The CEO and chat
description: Say what you want in plain words, or talk to one agent.
---

## Let the CEO plan

The CEO is an agent that turns what you want into tasks for the others.

1. Open **Office**. If you have more than one project, pick one at the top.
2. Type what you want in the bar at the bottom, for example "Add a dark mode to the settings page and write a release note".
3. Select **Send** or press Enter. For a new line, press Shift+Enter.
4. The plan appears on the right, in the **CEO** tab and in **Approvals**. Change or remove tasks or pick another agent, then select **Create tasks**. If you don't like it, select **Dismiss**.

Nothing starts before you confirm.

The CEO also understands requests like these:

| Say                               | What happens                                      |
| --------------------------------- | ------------------------------------------------- |
| "Pick up ENG-12"                  | It starts a task you already have.                |
| "Work on the next task"           | It picks an open task that waits on nothing else. |
| "Finish the goal Launch the beta" | It offers to run all open tasks of that goal.     |

For "the next task", the CEO picks the one that holds up the most other tasks, then the lowest milestone, then the oldest. It picks one task each time you ask. To work through many, use [**Run backlog**](../workflow-steps/#run-many-tasks).

:::note
The CEO uses OpenRouter at first. If it can't plan, open **Agents**, select the CEO and check its connection, or pick another runtime.
:::

To let plans start without asking you, open the project's settings and turn on **Create CEO plans without asking**. Set how many tasks a plan may have at most. **Undo** on the plan cancels the tasks that haven't started.

## Skip the CEO

Start with `@` and a name to give the task to one agent: `@Ada fix the login form`. It starts at once. A list of your agents opens when you type `@`; keep typing to narrow it, then press Enter to pick.

## Speak instead of typing

Hold the microphone button next to **Send** and talk. Your words appear in the bar, and nothing is sent until you send it. This works in Chrome, Edge and Safari.

Your browser turns speech into text, and some browsers use an online service for that.

## Chat with one agent

Open **Chat**, pick an agent and write. The agent works in the project chosen in the top bar. You can also type `@` in the message box to pick the agent. Claude and Codex agents remember the conversation and keep working on the same files. You can chat with the CEO too: its plan waits right under its reply, and a new plan replaces the one before it.

Use a chat for questions and small changes, and a task for work you want to keep track of.
