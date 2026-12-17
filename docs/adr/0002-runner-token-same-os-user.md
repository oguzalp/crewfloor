# ADR 0002: Agents run as the runner's OS user; the runner token is an accepted exposure

- Status: accepted
- Date: 2026-12-08
- Issue: #14 (pre-public #69 decision 2, #270)
- Revised: 2026-12-17 (#14): credentials guard, public issue numbers, revisit trigger

## Context

A runner holds a bearer for the control plane: `RUNNER_TOKEN` for the env runner, a `cf_run_` token for a remote one (pre-public #67). The runner deletes `RUNNER_TOKEN` from its own environment, and platform tools use only the per-run token (pre-public #266), so no agent is handed the runner's credential. But agents run as the same operating system user as the runner. An agent with shell access can still read the token from the runner's `.env` or process.

Locally the API listens on loopback, so a leaked token is useful only on that machine. With the control plane on a domain (#5), a leaked runner token works from anywhere until it is revoked.

## Decision

- **Accept the exposure and document it** (option a). Agents keep running as the runner's OS user.
- Per-run isolation from the runner (a separate OS user or a container per run, on macOS and Linux) is #124.

Why the extra risk is small:

- The same agent can already read every provider key in that `.env`, every repository the runner can reach, and the user's git and SSH credentials.
- A runner token reaches only that runner's projects: commands and events are routed and owned per runner. A default runner also sees host-level work (tracker sync, connection tests, reports).
- **Revoke** in Settings › Runners cuts the token off on its next request.

## Consequences

- DEPLOYMENT.md advises: run a runner as a dedicated OS user or on its own VM; do not make a machine that runs untrusted agents the default runner; revoke a runner on any suspicion.
- The user guide keeps the known-limit note under _Run agents on other machines_.
- #124 is the agent sandbox issue.

## Credentials guard (#14, 2026-12-17)

`decide()` denies, before any category or command rule, a request that touches the runner's `.env` or its key file (`~/.crewfloor/runner-key`): a Claude file tool on that path, an ACP tool call whose input or locations name it, or a shell command (Claude, Codex, ACP) that contains the path. OpenCode also gets those files as `deny` patterns in its own read and edit rules, since its quiet reads never ask. It is best effort and does not change this decision: a command that builds the path at run time, a read of the runner's process, or a Codex command it runs without asking still gets through.

## Revisit when

Before the control plane serves more than one user (#5), or before a runner runs agents its owner does not trust: then #124 is required, and a new ADR supersedes this one.
