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

To give a skill to every Claude and Codex agent, turn on **Available to all agents** on its card. If you already have skills for Claude Code or Codex, **Discover local skills** finds them and lets you import a copy.

## Tools from other apps

Agents can use other apps through MCP servers. MCP is a common way to connect AI to tools, and many apps offer a server.

1. Open **MCP**. If you already use servers in Claude Code or Codex, select **Discover from this machine**. If not, select **MCP server** and fill in what the app's instructions say.
2. If the server needs a key, put the key in the settings file (`crewfloor config` shows where it is), run `crewfloor restart`, and enter only its name here.
3. Select **Check** to see if it works.
4. Select **Access** and choose which agents may use it.

An agent gets only the servers you give it. Give each one what its job needs and no more. Every extra tool costs a little on each run, and it is one more thing the agent could misuse.
