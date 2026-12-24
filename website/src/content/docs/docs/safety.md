---
title: Safety and privacy
description: What stays on your computer, what doesn't, and what agents can do.
---

## What stays on your computer

- Your projects.
- Your keys. Only the runner on your computer can read them. A key you paste is encrypted in the browser first.
- Your tasks, runs and settings, in a database on your computer.

Crewfloor on your own computer can't be opened from other devices.

## What leaves it

- **Your AI provider** gets what an agent reads for a task: your instructions, and the parts of files it looks at. The provider's own privacy terms apply.
- **Your tracker** gets status changes and comments, if you connected one.
- **Other apps** get what an agent sends them, if you gave it tools for them.

## What keeps agents in check

- They ask before they run commands or act outside your project, unless you allow it.
- They can't push straight to your main branch.
- In a Git project they work on a separate copy.
- A budget holds work that would cost too much.
- **Stop all** cancels everything.

## What you should know

:::caution
An agent that may run commands has the same rights on your computer as you. A separate copy of your project protects your files from mix-ups, but it is not a locked room.
:::

So:

- Keep **Run commands** on **Ask** until you trust an agent with a job.
- Only add projects, skills and tools from people you trust. Text inside them can steer an agent.
- Don't put passwords or keys in tasks or chats.
- Read what an agent changed before you use it. AI makes mistakes.

## Found a security problem?

Please don't post it publicly. Report it in private, as described in the [security policy](https://github.com/oguzalp/crewfloor/blob/main/SECURITY.md).
