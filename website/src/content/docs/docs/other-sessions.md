---
title: Agents outside Crewfloor
description: See sessions you started elsewhere, and let other tools add tasks.
---

## See sessions you started yourself

If you also use Claude Code, Codex or Cursor in a terminal or editor, Crewfloor can show those sessions next to your own agents.

1. Open **External sessions**.
2. Under **Local agent monitoring**, select **Enable Claude**, **Enable Codex** or **Enable Cursor**.
3. Restart sessions that are already open.

They appear as guests in the office. Crewfloor only watches them, so you answer or stop them where you started them. It does not record what you typed, but it does keep Claude's replies.

This adds a small hook to the tool's own settings. Crewfloor makes a backup of the settings first, and **Disable** removes the hook again.

## Let other tools add tasks

Claude Code, Codex and Cursor can create, read and start Crewfloor tasks.

1. Open **Settings → API tokens** and select **Create token**.
2. Choose what it may do and copy the token. It is shown only once.
3. Crewfloor then shows the setup for each tool. Copy the one you use.

Treat the token like a password. If it gets out, select **Revoke**.

Scripts can use the same token with the [REST API](https://github.com/oguzalp/crewfloor/blob/main/docs/API.md).
