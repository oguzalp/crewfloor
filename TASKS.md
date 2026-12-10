# Tasks

> **Delivery status moved to GitHub Issues on 2026-11-22:** https://github.com/oguzalp/crewfloor/issues (milestones F0–F4).
> Use the `start-work-item` and `close-work-item` skills. Everything below is history from the Agent Manager era, not status.

## History (before 2026-11-22)

### Active

### Waiting On

### Someday

- [ ] **Additional execution adapters** - Cursor and a specified DeepSeek harness; Cursor local hook observation is implemented.
- [ ] **Linear backlog connection** - connect and select project before publishing issues.

### Done

- [x] ~~**Live provider acceptance**~~ (2026-09-15) - Codex launch/write isolation and continuation pass. Claude launch/write isolation passed after the real provider-originated approval was allowed once: 12 persisted events, retained session and isolated worktree, exact requested file, unchanged source checkout, and completed status.
- [x] **Host observation enablement (2026-09-15)** - enabled and verified additive global hooks for Claude Code, Codex CLI, and Cursor after explicit approval. Existing settings were preserved and backups are written when prior files change; runner state reports all three providers enabled.
- [x] **CLI-first provider execution (2026-09-14)** - Codex remains on its installed CLI App Server protocol; Claude managed execution now spawns the installed CLI stream-json protocol for launch, continuation, streaming, approvals, subagents, usage, and cancellation. The Agent SDK dependency was removed; SDKs are reserved for capabilities unavailable through provider CLIs. Protocol fixtures cover success, denial/failure, and uncertain EOF without provider calls.
- [x] **Local-agent detail and task visibility (2026-09-14)** - Claude Code response-boundary messages are redacted, persisted, and shown in expanded local-agent activity; fresh local sessions appear as read-only kanban cards mapped to in-progress, blocked, or review without creating product tasks. Typecheck, 34 unit/protocol tests, 9 isolated PostgreSQL integration tests, build, lint, formatting, and 4 browser tests pass. The rebuilt local stack and native runner are running; no provider call was made.
- [x] **Initial repository checkpoint (2026-09-14)** - reviewed the untracked set, confirmed secrets, local state, backups, dependencies, and test artifacts are ignored, and created the first local Git commit after the non-paid release gates passed.
- [x] **Non-paid release review (2026-09-14)** - completed focused UI/security/correctness review; prevented approval decisions from being dispatched after terminal runs, made `pnpm doctor` fail when a dependency or API health check fails, and stopped Docker images from retaining pnpm download metadata. Typecheck, 33 unit/protocol tests, 9 isolated PostgreSQL integration tests, build, lint, formatting, 4 isolated browser tests, authentication/origin/runner-auth checks, and SSE reconnect passed. No provider calls were made.
- [x] **Foundation and management surfaces (2026-09-14)** - workspace, database, Docker services, authentication, host runner, durable events, Codex/Claude adapters, worktrees, approvals, overview, agents, tasks, skills, schedules, and settings are implemented. Live provider acceptance is tracked separately above.
- [x] **Readable interface typography (2026-09-14)** - increased every shared UI text size by 3px through one stylesheet token; rebuilt the running web container and verified its served CSS; production build and all 4 browser tests pass, including responsive navigation.
- [x] **Global local-agent observation (2026-09-14)** - Claude Code, Codex CLI, and Cursor hooks can be enabled across all local projects; the dashboard shows provider, project path, freshness-aware status, latest activity, and bounded activity history without importing prompt or tool content. External sessions remain observation-only.
- [x] **Docker and recovery acceptance (2026-09-14)** - isolated web/API/worker/PostgreSQL startup; worker and fixture-runner SIGKILL recovery; no replay of uncertain execution; retained workspace lock; outbox deduplication; authenticated SSE reconnect. No paid provider runs.
- [x] **Restore regression (2026-09-14)** - reproduced pg-boss inherited-constraint failure when replacing an existing database. Restore now drops the owned queue schema and applies the dump plus recovery updates in one transaction. Two replacement restores passed; malformed SQL rolled back while retaining existing task data and queue partitions.
- [x] **User guide (2026-09-14)** - added `docs/USER_GUIDE.md` and a README link; covers setup, task/run workflows, approvals, review, presets, skills, schedules, external observation, and troubleshooting against current UI and backend behavior. Documentation does not establish live-provider acceptance.
- [x] **Execution safety review (2026-09-14)** - continuation idempotency keys now include session/worktree identity; Codex interrupted/unknown turns no longer succeed. Regressions reproduced before fixes.
- [x] **Local verification baseline (2026-09-14)** - typecheck, 23 unit/protocol tests, 7 isolated PostgreSQL integration tests, build, lint, formatting, and 3 browser tests pass. Launch browser test now creates its own fixture and uses the accessible combobox name.
