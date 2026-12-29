---
title: Agents outside Crewfloor
description: See sessions you started elsewhere, and let other tools add tasks.
---

## See sessions you started yourself

If you also use Claude Code, Codex or Cursor in a terminal or editor, Crewfloor can show those sessions next to your own agents.

1. Open **External sessions**.
2. Under **Local agent monitoring**, select **Enable Claude**, **Enable Codex** or **Enable Cursor**.
3. Restart sessions that are already open.

They appear as guests in the office. Crewfloor only watches them, so you answer or stop them where you started them. At first it does not record what you typed, but it does keep Claude's replies.

To read whole conversations, set the capture level next to Claude Code or Codex to **Full transcript**. Then select a session's title. If nothing is shown yet, select **Load transcript**: Crewfloor reads the conversation from the file the tool keeps on your computer. This also works for sessions from before you enabled monitoring. Long conversations open at the newest messages; **Load earlier messages** goes back.

This adds a small hook to the tool's own settings. Crewfloor makes a backup of the settings first, and **Disable** removes the hook again.

## Let other tools add tasks

Claude Code, Codex and Cursor can create, read and start Crewfloor tasks.

### 1. Create a token

1. Open **Settings → API tokens** and select **Create token**.
2. Give it a name, choose what it may do and when it ends.
3. Copy the token. It is shown only once.

| It may             | What that means                                                         |
| ------------------ | ----------------------------------------------------------------------- |
| `read`             | See projects, agents, tasks, runs and approvals                         |
| `tasks:write`      | Create and change tasks, and comment on them                            |
| `runs:write`       | Start and cancel work                                                   |
| `approvals:decide` | Answer approvals. Leave this off, or an agent can approve its own work. |

### 2. Save it on your computer

Add this line to `~/.zshrc` (Mac) or `~/.bashrc` (most Linux systems) and open a new terminal:

```sh
export CREWFLOOR_TOKEN=paste-the-token-here
```

### 3. Set up your tool

After you create a token, Crewfloor shows these steps with the right address filled in.

**Claude Code:** run this in a terminal.

```sh
claude mcp add --transport http crewfloor http://localhost:4310/mcp --header "Authorization: Bearer $CREWFLOOR_TOKEN"
```

**Codex:** add this to `~/.codex/config.toml`.

```toml
[mcp_servers.crewfloor]
url = "http://localhost:4310/mcp"
bearer_token_env_var = "CREWFLOOR_TOKEN"
```

**Cursor:** add this to `~/.cursor/mcp.json`. If Cursor doesn't connect, quit it and start it from a new terminal.

```json
{
  "mcpServers": {
    "crewfloor": {
      "url": "http://localhost:4310/mcp",
      "headers": { "Authorization": "Bearer ${env:CREWFLOOR_TOKEN}" }
    }
  }
}
```

### 4. Try it

Ask the tool: "Create a Crewfloor task to update the readme." The task appears on your board.

Treat the token like a password. If it gets out, select **Revoke**.

Scripts can use the same token with the [REST API](https://github.com/oguzalp/crewfloor/blob/main/docs/API.md).
