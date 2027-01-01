---
title: Connect an AI account
description: Use Claude, Codex, OpenRouter or OpenCode with your agents, and choose a model.
---

Agents need an AI account to think with. You can use several, and give each agent its own.

## Use your own Claude or Codex sign-in

If Claude Code or Codex already works in your terminal, there is nothing to connect. Leave **Connection** on **None** in the agent, and it uses that sign-in.

Check **Settings → Runtimes** to see whether Crewfloor found the tool. Whether you are signed in only shows when an agent starts.

When Crewfloor runs on a server for a team, each person signs in on the computer of their own runner. Then open **Settings → Runners**, select **Edit** on that runner and choose **Mine: for runs that I start**. Your plan then pays for the runs you start, and nobody else can use it.

A Claude sign-in ends after a while. For agents that work while you are away, [create one that lasts longer](../troubleshooting/#claude-or-codex-cant-sign-in).

## Use an Anthropic key

1. Create a key in the [Claude Console](https://platform.claude.com/settings/keys).
2. In **Settings → Connections**, select **Add connection** and choose **Anthropic API key**.
3. Paste the key into **Secret**, save, and select **Test**.
4. Open an agent, select **Edit** and pick the connection under **Runtime and model**.

You pay Anthropic for what the agent uses.

## Use OpenRouter

OpenRouter gives you models from many companies with one key. The [CEO](../ceo-and-chat/) uses it at first.

1. Create a key at [openrouter.ai/keys](https://openrouter.ai/keys).
2. Add a connection of the kind **OpenRouter API key** and paste it.
3. In the agent, choose the **OpenRouter** runtime, the connection and a model.

Agents on this runtime can write, research and use the [tools you give them](../skills-and-tools/), but they can't open files or run commands. Such a run can't be continued either. Start a new one instead.

## Use OpenCode

[OpenCode](https://opencode.ai/) is a coding agent that works with almost any model, and it can work with files.

1. Install OpenCode on the computer that runs your agents.
2. In the agent, choose the **ACP agent** runtime and pick OpenCode.
3. Choose a connection. With OpenRouter, write the model as `openrouter/` and its name, for example `openrouter/deepseek/deepseek-v4`. With **None**, OpenCode uses its own sign-in.

It can't do steps of a workflow that [runs without you](../workflows/#let-it-run-without-you) yet, and it doesn't get your skills.

## Choose a model

Open **Model** in the agent. The list comes from the provider and shows what your account can use now. It shows the models you already use first. Type to search all the others. **Runtime default** leaves the choice to the tool.

If it says **Showing the built-in list**, the runner is offline or the provider refused the key. The reason is shown below the list.

Bigger models are better at hard work and cost more. **Effort** sets how long the model thinks before it answers. Medium is a good start.

## When you reach your plan's limit

Claude subscriptions have a limit for every 5 hours and every week. **Settings → Runtimes → Plan usage** shows how close you are. Runs that would start on the same sign-in wait until the limit resets.
