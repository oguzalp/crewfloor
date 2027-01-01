---
title: Skills and tools
description: Teach agents how you work, and give them access to other apps.
---

## Skills

A skill is a page of instructions that agents can reuse, such as "how we write release notes". Write it once instead of repeating it in every task.

1. Open **Skills & Plugins** and select **Create skill**.
2. Write it like this:

   ```markdown
   ---
   name: release-notes
   description: How we write release notes. Use it for every release.
   ---

   Write for customers, not developers.
   Start with what is new, then what is fixed.
   Keep each point to one sentence.
   ```

3. Save it, then open an agent and choose the skill under **Skills and MCP**.

The description matters: it is how the agent knows when to use the skill. The name can have small letters, numbers and hyphens.

To give a skill to every Claude and Codex agent, turn on **Available to all agents** on its card. If you already have skills for Claude Code or Codex, open the **On this Mac** tab: **Discover local skills** finds them and lets you import a copy.

### Change a skill later

Open its card, edit the text and save. **Version history** keeps every older version, and **Restore** brings one back.

Agents use the newest version. If one agent should stay on an older one, open the agent and choose that version next to the skill.

Skills that a project keeps in its own `.claude/skills` or `.agents/skills` folder work there without importing them.

## Plugins

A plugin is a ready-made bundle of skills and tools for Claude agents.

1. Open **Skills & Plugins**, then the **Plugins** tab, and select **Install plugin**.
2. Search for what you need and select **Choose**.
3. Read what the plugin brings and runs. If you see a yellow note, it runs programs on your machine: install it only if you trust its author.
4. Choose which departments and agents may use it, and select **Install**.

When a newer version exists, the plugin's row shows **Update**. Nothing updates by itself. Claude Code must be installed on the machine where your agents work.

## A browser for your agent

An agent with a browser can open your app, click through it and show you screenshots.

1. Open the agent, select **Edit** and go to **Browser**.
2. Select **Its own browser**. If a yellow line says that the plugin or Chrome is missing, follow what it says.
3. Save, then ask the agent to open a page and take a screenshot. The picture shows in the run.

The browser is clean: it has none of your accounts, and every run gets a new one. With **Use the browser without asking** on, the agent looks and clicks on its own. It can open any site your machine can reach, so switch this off if you want to approve each step. With **Add proof to the task** on, it adds the screenshots that show its result to the task.

## Tools from other apps

For Gmail, Google Drive, Google Calendar, Salesforce, Slack and monday.com, see [Give agents apps](../apps/).

Agents can use any other app through MCP servers. MCP is a common way to connect AI to tools, and many apps offer a server.

1. Open **Apps (MCP)**. If you already use servers in Claude Code or Codex, select **Discover from this machine** and import them. If not, select **MCP server** and fill in what the app's instructions say:
   - If they give you a **command**, choose **stdio**. Enter the first word as the command, and each word after it on its own line under **Arguments**.
   - If they give you a **web address**, choose **HTTP** and enter it as the URL.
2. If the server needs a key, put the key in the settings file (`crewfloor config` shows where it is), run `crewfloor restart`, and enter only its name here.
3. Select **Check** to see if it works.
4. Select **Access** and choose which departments and agents may use it. After a check you can also allow only some of its tools.

The dot on the row is green when the server works. If it is red, the reason is below the name.

An agent gets only the servers you give it. Give each one what its job needs and no more. Every extra tool costs a little on each run, and it is one more thing the agent could misuse.
