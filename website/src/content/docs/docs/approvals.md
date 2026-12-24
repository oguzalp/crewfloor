---
title: Approvals and control
description: Answer agents, set what they may do on their own, and stop them.
---

Agents ask before steps you want to know about. The question waits in your approvals, and the agent waits with it.

## Answer a request

1. Select the bell at the top. A dot means something is waiting.
2. Read the card. It shows which agent asks, what kind of step it is, and the exact command or change.
3. Select **Approve** or **Reject**.

![A request from an agent to run a command, with Reject and Approve](../../../../../docs/images/approval.webp)

An answer can't be taken back, so read the command first. If you don't understand it, reject it and ask the agent in **Chat** what it was for.

Sometimes an agent asks you a real question instead. Pick an answer or write your own, then select **Send answers**.

## Stop being asked about the same thing

If you keep approving the same kind of step, you have two choices on the card:

- **Always allow** for one command, such as `npm`. Only commands that start with it stop asking.
- **Always allow Run commands** for that agent. It then runs any command without asking.

The first one is safer. You can change both later in the agent's **Permissions**.

## What agents can never do

Some commands are refused whatever you allow: pushing straight to the `main` or `master` branch, overwriting history with a force push, and skipping a project's own checks.

## Stop an agent

| You want to                            | Do this                                                  |
| -------------------------------------- | -------------------------------------------------------- |
| Stop one run                           | Open the run and select **Cancel run**.                  |
| Hold one agent                         | Open the agent and select **Pause**.                     |
| Let current work finish, start no more | Select **Stop all** at the top, then **Pause queue**.    |
| Stop everything now                    | Select **Stop all**, then **Stop all** again to confirm. |

Stopping does not undo what an agent has already changed.
