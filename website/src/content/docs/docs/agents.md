---
title: Agents
description: Hire agents, choose how they think, and decide what they may do.
---

An agent is an AI worker with one job. Two or three agents with clear jobs are easier to follow than ten that overlap, so start small.

![The Agents screen with an org chart: a tech lead and a product manager with their teams](../../../../../docs/images/agents.webp)

## Hire one

1. Open **Agents** and select **Hire from a template**.
2. Pick a template: Developer, QA, Senior reviewer, Content writer, Editor, Support, Support lead or Sales. You can also hire a whole team at once.
3. Check the name and select **Hire agent**.

To build one from nothing, select **New agent**.

## Change how an agent works

Select an agent's card, then **Edit**.

**Instructions** tell the agent how to do its job every time, for example "Answer in British English and keep it short." What it should do right now belongs in the task, not here.

**Runtime and model** decide what the agent runs on:

| Runtime        | Good for                                                          | Can work with files |
| -------------- | ----------------------------------------------------------------- | ------------------- |
| **Claude**     | Code, and most other work                                         | Yes                 |
| **Codex**      | Code, with OpenAI's models                                        | Yes                 |
| **OpenRouter** | Writing, support and sales, with almost any model                 | No                  |
| **ACP agent**  | Code with [OpenCode](https://opencode.ai/), on the model you want | Yes                 |

**Connection** decides who pays. **None** uses the sign-in of Claude Code or Codex on your computer. [Connect an AI account](../ai-accounts/) explains the choices and the models.

**Permissions** decide what the agent may do: **Allow** means it goes ahead, **Ask** means it waits for you, and **Block** means it can't. A new Claude agent starts like this:

| Action                                          | At first |
| ----------------------------------------------- | -------- |
| Read files                                      | Allow    |
| Write files                                     | Allow    |
| Run commands                                    | Ask      |
| Push branch                                     | Block    |
| Merge PR                                        | Block    |
| External action, such as email, posts, payments | Ask      |

Changes apply to the runs you start afterwards.

For exact rules, such as "always allow `npm test`", see [Rules for commands](../approvals/#rules-for-commands).

**Skills and MCP** gives the agent [skills and tools](../skills-and-tools/). **Budget** sets a limit for the month and for each run.

## Limit an agent to some projects

An agent works in all your projects unless you say otherwise. To keep a specialist to one project, open **Edit**, go to **Identity** and choose the project under **Projects**. The agent is then offered, picked by the CEO and run only there.

To let it work everywhere again, take all projects off.

## Let an agent remember

An agent starts every task fresh. **Notes** save it from learning the same thing twice, for example "Start the database before the tests."

1. While it works, the agent may suggest a note. It does not wait for your answer.
2. Open the bell. The card shows what it suggests and which task it comes from.
3. Select **Keep**, change the text with **Edit**, or select **Discard**.

The agent gets the notes you keep at the start of every new task in that project. Select the agent to read, add, change or delete its notes.

Read a note before you keep it, because the agent follows it like an instruction. Rules for all your agents belong in the project's `CLAUDE.md` or `AGENTS.md` file.

You don't want suggestions? Select **Edit** on the agent and clear **Suggest notes** under **Instructions**.

## Use a good agent again

Select the agent's card and then **Save as template**. It appears next to the others when you hire.

## Share a team

You can save agents, their skills and workflows in one file and use it in another Crewfloor.

- **To share:** open **Agents**, select **Export team** and tick what goes in. Read the preview, then select **Download file**. Your keys and accounts are never in the file.
- **To use a team file:** select **Import team** and choose the file. Read what it adds, then select **Import team**.

Someone else may have written the file, so read the instructions first. The new agents get at most your default permissions, and workflows arrive turned off.

## Pause or retire one

Open the agent and use **Pause** to hold it, **Stop** to also cancel what it is doing, and **Resume** to let it work again.

## Is it doing a good job?

Select an agent to see its last 30 days: how many runs succeeded, how often its work passed review and what a finished task cost. **Budget → Quality** compares all agents.
