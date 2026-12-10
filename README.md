# Crewfloor

> Formerly **Agent Manager**. Upgrading an existing install? Run `pnpm setup` once: it keeps your current database and Docker volume by adding `DB_NAME=agent_manager` and `DB_VOLUME=agent-manager_postgres-data` to `.env`. New installs use `crewfloor`. Before the first start after upgrading, stop the old containers once with `docker compose -p agent-manager down` (no `-v`: that keeps the data volume).

A local command center for Codex and Claude agents: live activity, nested sessions, tasks, approvals, Git diffs, versioned skills, and scheduled work.

The interface runs at **http://127.0.0.1:4311**. Docker runs Next.js, Express, the job worker, and PostgreSQL. A native Node runner accesses your Mac’s repositories and provider credentials. Cursor and DeepSeek are explicitly marked as planned integrations.

For step-by-step instructions, read the [Crewfloor user guide](docs/USER_GUIDE.md).

## Start locally

Requirements: Docker Desktop running, Node.js 22.12+, pnpm 11.10, Git, and the installed provider CLIs for managed runs. Codex and Claude can use their existing CLI login or host API-key configuration.

```sh
pnpm install
pnpm setup
```

Edit `.env` locally:

- `APP_TOKEN`: generated one-time setup token; the app asks for it once, when you create your account.
- `RUNNER_TOKEN`: generated machine credential; keep it private.
- `PROJECT_ROOTS`: comma-separated allowed directories, default `~/Projects`.
- `CODEX_BIN`: defaults to `codex`. An absolute executable path also works.
- `CLAUDE_BIN`: defaults to `claude`. An absolute executable path also works.
- `ANTHROPIC_API_KEY`: optional; when set, the Claude CLI receives it on the host.

```sh
pnpm start:local
```

Open **http://127.0.0.1:4311**, create your account (the setup screen asks for `APP_TOKEN` once), and add a project in Settings. Start a run from **Launch agent**. A Git project needs at least one commit; the default base is committed `HEAD`. Non-Git projects run in place with one writer per directory.

Provider credentials remain on the host. Compose passes only the database and application control credentials to the service containers. The runner removes application control credentials from provider subprocess environments. No API keys belong in task prompts, Git, or screenshots.

```sh
pnpm doctor             # Docker, API and CLI readiness
pnpm stop:local         # Stop runner and services; preserve data
pnpm runner             # Run the host runner in your terminal
```

After changing host credentials, stop the existing runner and start it again. `.local/runner.log` contains background-runner diagnostics. API and worker logs are available through `docker compose logs api worker`.

## Daily workflow

1. **Projects:** register an absolute path covered by `PROJECT_ROOTS`.
2. **Tasks:** create an outcome with context, then launch a linked agent. Successful execution moves a linked task to _Ready for review_. Only you mark it _Done_.
3. **Runs:** inspect streamed responses, execution events, approval requests, provider-reported usage, and the final diff. Cancel active work, continue a finished session in its worktree, or retry in a fresh worktree.
4. **Approvals:** allow once or deny provider permission requests in the approval inbox. No automatic merge, push, or permission bypass is enabled.
5. **Skills:** discover local `SKILL.md` files, import independent copies, edit them, view revisions, and assign them to agents or runs. A conflicting project skill fails explicitly; rename the copy or resolve the project file before retrying.
6. **Schedules:** create one-time jobs or cron schedules. The timezone defaults to your browser's time zone (the API falls back to UTC). The browser date input uses your browser timezone for one-time jobs. Jobs requiring approval wait in the inbox.

The command palette is available with **⌘K / Ctrl+K**. Dark/light theme and page selection survive reloads. Layouts support both desktop and narrow screens.

### External observation

In Settings, **Discover Codex history** registers that project for periodic history refresh. Stored history is labelled _unknown_; listing a stored thread does not establish that it is currently running elsewhere.

**Connect Claude hooks** adds project-scoped hooks while retaining existing settings and writing a backup. New Claude Code sessions report lifecycle events through a local spool helper with no API credentials. Existing sessions may need to restart to load hooks. Notifications become stale after one minute without new evidence.

External sessions are observation-only. Subagent parentage comes from explicit provider IDs, never from text matching. A completed spawn-tool call is not treated as a completed child agent.

## Architecture

```text
Browser → Next.js :4311 → Express :4310 → PostgreSQL :54329
                                  ↑             ↑
                  authenticated host runner   pg-boss worker
                         ↙          ↘
                   Codex CLI       Claude CLI
```

- `apps/web`: Next.js, React, Tailwind, shadcn-style Radix components, Geist fonts, REST and SSE client.
- `apps/api`: Express routes, Drizzle schema/queries, transactional versioned SQL migrations (`apps/api/migrations`), scheduling and dispatch.
- `apps/runner`: host-only execution, durable journal/outbox, worktree locks, provider adapters, skill materialization and external observation.
- `packages/shared`: validated contracts, statuses, scheduling helpers, redaction and output bounds.
- `TASKS.md`, `CLAUDE.md`, `AGENTS.md`: development history and agent working rules. Product tasks are stored in PostgreSQL separately.

Codex's stdio protocol is tested against CLI **0.153.4** and Claude's stream-json protocol against CLI **2.1.272**. Provider adapters use installed CLIs first; an SDK may be added only for a capability an installed CLI cannot safely perform. Review protocol fixtures before upgrading either integration. Models default to provider configuration; a run or preset can specify a model explicitly.

### API contracts

Browser requests use an HttpOnly, SameSite cookie holding an opaque session id that the server can end; runner endpoints require a separate bearer credential. State-changing requests validate browser origins. Services bind to loopback on the Mac; this release does not implement remote access or team accounts.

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

The browser preserves an uncertain launch's idempotency key across retry/reload. Run events are unique by event ID and source sequence. Dispatch uses PostgreSQL locks and two global execution slots. The host records intent before acknowledgment or effects. A restart never automatically replays an uncertain coding run.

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

Restoration pauses schedules and marks uncertain runs interrupted. It replaces the pg-boss queue schema before loading the backup so existing partition constraints do not block replacement. The restore and recovery updates run in one transaction; SQL errors roll back to the previous database state. Back up `.local/runner` separately while stopped to preserve journals, worktrees, and observation configuration. `.env` contains secrets and should be backed up separately with appropriate access controls. So does the runner key, `~/.crewfloor/runner-key` (or `CREWFLOOR_RUNNER_KEY`): keys pasted in Settings › Connections are stored in the database sealed to it and cannot be read without it. A restored database on a runner with another key shows those connections as **re-enter key**.

## Development

Contributions are welcome: read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md). Crewfloor is licensed under [Apache-2.0](LICENSE).

### Checks

```sh
docker compose up -d db
pnpm db:migrate
pnpm dev
```

Stop the Docker API/worker/web services before starting the native development stack to avoid conflicting ports. `pnpm dev` starts the API, worker, runner, and Next.js development server together.

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm format:check

docker compose exec -T db createdb -U agent crewfloor_test
TEST_DATABASE_URL=postgres://agent:agent@127.0.0.1:54329/crewfloor_test pnpm test:integration

pnpm exec playwright install chromium
pnpm test:e2e
pnpm seed:demo
pnpm test:live --provider=codex --write
pnpm test:live --provider=claude --write
node --import tsx scripts/verify-runtime.ts --continue
```

Unit/protocol tests use clearly labelled fixtures and no paid model calls. Integration tests require a dedicated database ending in `_test`. Browser tests start their own stack (API on 4320, web on 4321, no host runner) against a separate `<db>_e2e` database in the same PostgreSQL, dropped, created and migrated each time that stack starts (`scripts/e2e-stack.mjs`); the specs run one at a time, so fixtures never reach the data you use; a stack already on 4321 is reused, and `WEB_URL=…` points the suite at another running stack instead. The test web builds into `apps/web/.next-e2e`, so it runs beside `pnpm dev`. After a browser run, the teardown archives agents whose names match what the specs generate (`tests/browser/fixture-agents.ts`), so do not give real agents names of that shape; add a pattern there when a spec creates a new name. `pnpm seed:demo` adds a small demo team to the running app (six agents with reporting lines, a goal with seven tasks across the board, two budgets) through the API; it does nothing when the demo goal already exists and starts no runs. For a public, read-only showcase with simulated live runs, see [Public demo](docs/DEPLOYMENT.md#public-demo). Live checks use a separate verification repository under `.local`, consume actual provider usage, and never auto-approve requested tools.

### Known boundaries

- Claude live execution uses the installed CLI's existing login or an optional host API key. Runner readiness confirms the binary; the CLI validates authentication when a run starts.
- Codex command/file approvals and Claude CLI `can_use_tool` approvals are supported. Unsupported interactive request types return an explicit error instead of being guessed or auto-approved.
- Cached-token and cost data are displayed only when reported by the provider. The app uses stable instructions and skill snapshots; it does not promise cache hits or add artificial prompt padding.
- Worktrees isolate code changes; they are not a security sandbox. Provider permission controls remain in force.
- Cursor, a specific DeepSeek harness, Linear product integration, multi-machine access, and team accounts are outside this release. Linear remains an optional development backlog connection.

See [docs/VERIFICATION.md](docs/VERIFICATION.md) for past verification evidence.
