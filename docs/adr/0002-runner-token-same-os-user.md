# ADR 0002: Agents run as the runner's OS user; the runner token is an accepted exposure

- Status: accepted
- Date: 2026-12-08
- Issue: #69 (decision 2), #270

## Context

A runner holds a bearer for the control plane: `RUNNER_TOKEN` for the env runner, a `cf_run_` token for a remote one (#67). The runner deletes `RUNNER_TOKEN` from its own environment, and platform tools use only the per-run token (#266), so no agent is handed the runner's credential. But agents run as the same operating system user as the runner. An agent with shell access can still read the token from the runner's `.env` or process (#270).

Locally the API listens on loopback, so a leaked token is useful only on that machine. With the control plane on a domain (#69), a leaked runner token works from anywhere until it is revoked.

## Decision

- **Accept the exposure for #69 and document it** (option a). Agents keep running as the runner's OS user.
- Per-run isolation from the runner (a separate OS user or a container per run, on macOS and Linux) is #270's follow-up, not part of #69.

Why the extra risk is small:

- The same agent can already read every provider key in that `.env`, every repository the runner can reach, and the user's git and SSH credentials.
- A runner token reaches only that runner's projects: commands and events are routed and owned per runner (#67). A default runner also sees host-level work (tracker sync, connection tests, reports).
- **Revoke** in Settings › Runners cuts the token off on its next request.

## Consequences

- DEPLOYMENT.md advises: run a runner as a dedicated OS user or on its own VM; do not make a machine that runs untrusted agents the default runner; revoke a runner on any suspicion.
- The user guide keeps the known-limit note under _Run agents on other machines_.
- #270 stays open as the agent sandbox issue.
