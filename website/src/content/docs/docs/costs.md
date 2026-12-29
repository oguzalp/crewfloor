---
title: Costs and budgets
description: See what agents spend, and set limits.
---

Crewfloor is free. Your AI provider charges for what the agents use, on your own account.

![The Budget screen: cost per day, with a colour for each agent](../../../../../docs/images/budget.webp)

## See what you spend

The number at the top of the screen is what was spent today. A `~` in front of it means that part of it is an estimate or not known. Hover over it to see why.

**Budget → Usage** shows cost and tokens in charts:

- Choose **Daily**, **Weekly** or **Monthly** to see the numbers of today, this week or this month. The chart also shows the days, weeks or months before.
- Switch between **Cost** and **Tokens**, and split the columns by **Agent**, **Model** or **Runtime**.
- The **Agents** table shows what each agent spent, how many tokens it used and how much of its budget is gone.

Each run shows its own cost too.

:::note
If an agent uses your own Claude or Codex sign-in, the cost is an estimate. You pay your subscription, not this number.
:::

## Set a limit

1. Open **Budget → Budgets** and select **Add budget**.
2. Choose what it covers: one agent, a department, a project or everything.
3. Choose day, week or month, and the amount in US dollars.

You get a warning at 80 %. If a run would go over the limit, it waits and you find a card in your approvals: **Allow this run**, or let it **Wait** until the next period.

There is also a limit for each single run, the **Default per-run cap**. A run that reaches it stops.

A budget counts runs that start after you add it. If earlier runs already cost something, its line says so.

Budgets count what providers report to Crewfloor. For a hard stop, also set a limit in your provider's own account.

## Spend less

- Use a smaller model for simple work. Haiku and Sonnet cost less than Opus.
- Keep instructions short, and give agents only the tools they need.
- Open **Settings → Doctor**. It lists agents with costly settings and can fix many of them for you.
