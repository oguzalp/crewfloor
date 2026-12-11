# Operations

Recovery, backups and the details behind the [README](../README.md) for running Crewfloor on your own machine. For a domain, see [DEPLOYMENT.md](DEPLOYMENT.md).

## Recovery and backups

- **API disconnect:** events accumulate in the host outbox and are delivered with the same IDs when connectivity returns.
- **Runner crash:** previously started runs become _Interrupted_. Inspect the worktree before retrying. Uncertain folder locks are intentionally retained because a provider subprocess may have survived. Stop any surviving provider process, inspect the matching JSON lock under `.local/runner/locks`, then remove only that lock if safe. A new Git retry uses a different worktree.
- **Missed schedules:** stale recurring occurrences are skipped, including while the runner is unavailable. One-time jobs remain queued until the runner returns. A schedule never overlaps its own queued or active run.
- **Retention:** defaults to 30 days for events belonging to terminal runs and external observations. Active-run events are retained. This does not automatically delete worktrees, provider histories, or run metadata.

```sh
pnpm backup
node scripts/verify-backup.mjs /absolute/path/to/backup.sql
```

The verification command restores into a new scratch database, checks its schema and record counts, and removes that scratch database. It never replaces the application database.

**Settings → Backup & restore** runs the same backup and restore through the host runner, using files in `backups/`. A restore there needs the Docker stack and no unfinished runs; the runner delivers its pending events, stops api, worker and web, restores, and always starts them again.

For a real restore from the command line, first stop the runner and application services, then leave only PostgreSQL running:

```sh
pnpm stop:local
docker compose up -d db
pnpm restore /absolute/path/to/backup.sql --confirm
pnpm start:local
```

Restoration pauses schedules and marks uncertain runs interrupted. It replaces the pg-boss queue schema before loading the backup so existing partition constraints do not block replacement. The restore and recovery updates run in one transaction; SQL errors roll back to the previous database state. Back up `.local/runner` (journals and observation configuration) and `~/.crewfloor/worktrees` (run worktrees, `RUNNER_WORKTREE_DIR`) separately while stopped. `.env` contains secrets and should be backed up separately with appropriate access controls. So does the runner key, `~/.crewfloor/runner-key` (or `CREWFLOOR_RUNNER_KEY`): keys pasted in Settings › Connections are stored in the database sealed to it and cannot be read without it. A restored database on a runner with another key shows those connections as **re-enter key**.

## External observation

In Settings, **Discover Codex history** registers that project for periodic history refresh. Stored history is labelled _unknown_; listing a stored thread does not establish that it is currently running elsewhere.

**Connect Claude hooks** adds project-scoped hooks while retaining existing settings and writing a backup. New Claude Code sessions report lifecycle events through a local spool helper with no API credentials. Existing sessions may need to restart to load hooks. Notifications become stale after one minute without new evidence.

External sessions are observation-only. Subagent parentage comes from explicit provider IDs, never from text matching. A completed spawn-tool call is not treated as a completed child agent.

## API contracts

Browser requests use an HttpOnly, SameSite cookie holding an opaque session id that the server can end; runner endpoints require a separate bearer credential. State-changing requests validate browser origins. Locally, services bind to loopback; on a domain only Caddy is reachable ([DEPLOYMENT.md](DEPLOYMENT.md)).

| Interface                                             | Responsibility                                                       |
| ----------------------------------------------------- | -------------------------------------------------------------------- |
| `POST /api/v1/auth/setup`, `/auth/login`              | Create the one account with `APP_TOKEN`; sign in for a session       |
| `GET /api/v1/state`                                   | Dashboard snapshot; latest 200 runs / 300 sessions                   |
| `/api/v1/projects`, `/tasks`, `/skills`, `/schedules` | Management records                                                   |
| `/api/v1/agents`, `/departments`, `/connections`      | Agent configuration; `DELETE /agents/:id` archives                   |
| `POST /api/v1/runs`                                   | Create a run with a UUID `Idempotency-Key`                           |
| `/api/v1/runs/:id/{cancel,continue,retry}`            | Managed execution controls                                           |
| `POST /api/v1/approvals/:id`                          | An immutable allow/deny decision                                     |
| `GET /api/v1/events`                                  | SSE replay using `Last-Event-ID` or `after`                          |
| `/api/v1/runner/*`                                    | Protocol-v1 heartbeat, command acknowledgments, events and discovery |

The browser preserves an uncertain launch's idempotency key across retry/reload. Run events are unique by event ID and source sequence. Dispatch uses PostgreSQL locks and a configurable number of execution slots. The host records intent before acknowledgment or effects. A restart never automatically replays an uncertain coding run.

## Known boundaries

- Claude runs use the Claude Agent SDK with an API-key connection, or the installed Claude Code CLI with your own local sign-in. Runner readiness confirms the binary; the CLI validates its sign-in when a run starts.
- Codex command/file approvals and Claude CLI `can_use_tool` approvals are supported. Unsupported interactive request types return an explicit error instead of being guessed or auto-approved.
- Cached-token and cost data are displayed only when reported by the provider. The app uses stable instructions and skill snapshots; it does not promise cache hits or add artificial prompt padding.
- Worktrees isolate code changes; they are not a security sandbox. Agents run as the runner's operating-system user ([ADR 0002](adr/0002-runner-token-same-os-user.md)). Provider permission controls remain in force.
- Cursor and DeepSeek execution adapters are planned; Cursor sessions can already be observed.
