# Verification history

Dated acceptance and verification evidence from the Agent Manager era (formerly `memory/projects/agent-manager.md`). History, not status: delivery status lives in GitHub Issues.

Approved architecture: Docker web/API/worker/PostgreSQL plus a native Node host runner. Provider secrets never enter Docker. Installed provider CLIs are the primary execution transports; SDKs are permitted only for capabilities unavailable through a CLI. Codex uses its CLI App Server protocol and Claude uses its CLI stream-json/control protocol. External observations cannot control sessions.

Events and commands use durable IDs. Runtime status, observation freshness and task status are separate. Each Git run uses an isolated branch/worktree. Completed execution requests human task review.

## An agent's own browser (#285) — 2027-01-01

- Automated: `tests/browser.test.ts` (what may run without asking, server options, a missing browser named, Codex's question about a tool call), `tests/lean-defaults-integration.test.ts` (the setting on a launched run), `tests/browser/agent-browser.spec.ts` (editor and launch dialog). `BROWSER_TEST=1` adds a test with a real browser.
- On Linux without a display, with a stand-in for the model: Claude Code 2.1.358 with the installed plugin (two runs at the same time), Codex 0.153.4 and OpenCode 1.19.6 called the browser. Opening a page and taking a screenshot needed no approval with Claude Code and Codex, free code did, and no browser process was left after a stop. OpenCode asks for a screenshot when the agent may not write files.
- Live on 2027-01-02 on a Linux server: a Claude Code agent opened a public page and took a screenshot with the plugin installed from Crewfloor, in 25 seconds, without an approval. The screenshot showed in the run and no browser process was left. Fixed after it: the picture showed twice, its file ended up in the run's diff, and a one-line `@Name` message reached the agent twice.
- Not yet done: Codex with a real model, the Claude Agent SDK with a browser, macOS and Windows.

## Install plugins from the web app (#4) — 2027-01-01

- Automated: `tests/plugin-jobs.test.ts` (a stand-in `claude`: search order, preview without installing, a changed plugin or command refused, update check, errors without secrets), `tests/plugin-jobs-integration.test.ts` (access of the chosen agents only, no old grants after a new install, late, repeated and wrong answers, offline runner), `tests/browser/plugin-install.spec.ts` (search, warning, install, update, remove).
- With Claude Code 2.1.358 and no sign-in: `CLAUDE_PLUGIN_TEST=1` runs `tests/plugin-jobs-claude.test.ts`, which adds a list from a local Git repository, installs, updates and removes.
- Not yet done: a paid run of an agent with a plugin installed this way.

## Apps over MCP: several Salesforce servers (#174) — 2026-12-26

- Automated: `tests/mcp-apps.test.ts` (server addresses and sign-in pages with a My Domain, a server read from the URL Setup shows, one token for every server of its sign-in and for no other), `tests/mcp-apps-integration.test.ts` (one entry per server, a server added later to the same org, one sign-in and one new key for all of them, only the org's own sign-in page accepted, revoke with the last entry), `tests/browser/mcp-apps.spec.ts` (server list, pasted URL, added entries).
- Not yet done: a live sign-in for several servers, through a My Domain, and with the servers `platform/headless` and `platform/sobject-mutations`.

## Notifications outside the app (#179) — 2026-12-25

- Automated: `tests/notifications.test.ts` (texts without commands or errors, formats, address rules, redirects and timeouts, the browser's own grouping), `tests/notifications-integration.test.ts` (a burst, answered before sending, each event, three tries, a cut-off message, turning on, sealed address), `tests/browser/notifications.spec.ts` (an approval through the running worker to a local webhook and to the page's notification, with the browser's `Notification` replaced by a stand-in; clicking it; a blocked browser).
- Not yet done: a real Slack channel, ntfy on a phone, and a system notification on a desktop.

## A merge step that sends work back (#178) — 2026-12-24

- Automated: `tests/github-feedback.test.ts` (checks with logs, comments by write access and named bots, resolved, draft and handed-on comments, conflicts, unreadable comments; hand-written GitHub replies), `tests/merge-feedback.test.ts` (route, limits, quoting, size), `tests/merge-way-back-integration.test.ts` (a full round and merge, loop limit, no route, GitLab, Send back), `tests/browser/merge-way-back.spec.ts` (editor, card, review bots).
- Not yet done: a live round on a GitHub repository.

## Apps over MCP: Slack, and the callback on localhost (#174, part C) — 2026-12-24

- Fixed: Salesforce refuses `http://127.0.0.1` callbacks (public reports, among them claude-code#86233), so the address shown since part B could not be registered. Salesforce and Slack now get `http://localhost`.
- Automated: `tests/mcp-apps.test.ts` (user-token scopes, tokens without an end, Slack's errors with status 200, a read-only sign-in with leftover write scopes refused, revoke), `tests/mcp-apps-integration.test.ts` (callback host per provider), `tests/browser/mcp-apps.spec.ts` (the manifest follows **Allow changes**).
- Slack's addresses and scopes come from its documentation; that it takes an `http://localhost` callback and `is_mcp_enabled` in a manifest, from published tests by others.
- Fixed 2026-12-25: Slack refused the manifest live, because a bot user needs a bot scope. It now asks for `users:read` for the bot, which Crewfloor never uses.
- Live on 2026-12-25 with v1.3.0 on macOS: signed in to a Slack workspace (manifest with the bot scope added by hand) and to a Salesforce Developer Edition org. A Claude Code agent in Chat listed Slack channels, posted one message to a channel and ran one SOQL query, each after an approval.
- Not yet done: creating the Slack app from the corrected manifest as shown, and an agent changing a Salesforce record.

## Notes on a run's diff (#177) — 2026-12-24

- Automated: `tests/diff.test.ts` (hunks, header look-alikes, renames, binary, quoted paths, stored untracked files, cut diffs, note text and limits), `tests/workspace.test.ts` (new files, a user's `diff.noprefix`, a diff over 2 MB is cut), `tests/run-review-integration.test.ts` (one continuation for a repeated send, comment fallback, a stopped workflow, a newer run), `tests/browser/run-review.spec.ts` (range and file notes, reload, edit, send).
- A 518 KB diff in a development build: the page was ready 0.8 s after a reload, and opening its 10,000-line file took 2.2 s.
- Not yet done: a live run where a real agent receives the notes.

## Apps over MCP: Salesforce (#174, part B) — 2026-12-24

- Automated: `tests/mcp-apps.test.ts` (login host per org kind, consumer secret optional, server per org, choice and **Allow changes**, server names that would leave the address refused, a refused token renewed once and the call sent again, revoke), `tests/mcp-apps-integration.test.ts` (org and server kept, no shared client, an unexpected login host refused), `tests/browser/mcp-apps.spec.ts`.
- Addresses, scopes and setup steps come from Salesforce's documentation.
- Not yet done: the revoke address (the live sign-in is under part C).

## Apps over MCP: list, Google and monday.com (#174, part A) — 2026-12-24

- Automated: `tests/mcp-apps.test.ts` (read-only scopes unless changes are allowed, sealed tokens bound to their app, unticked permissions refused, revoke; relay: fixed address, wrong or ended run refused, tools outside the grant refused, streaming, one refresh during a run, no redirects, Check through the relay; Codex and Claude configuration without the token), `tests/mcp-apps-integration.test.ts` (sign-in to stored tokens, no ciphertext in answers, shared Google client, fixed address, refreshed tokens, revoke with the last app, launch payload), `tests/browser/mcp-apps.spec.ts`.
- Google's three MCP addresses answered a `tools/list` without a sign-in, so the addresses and tool names are real.
- Not yet done: a live sign-in with Google or monday.com, and an agent run that uses an app.

## Setup steps behind Connect with … — 2026-12-24

- Automated: `tests/oauth-integration.test.ts` (the shown callback address is the one a sign-in sends), `tests/browser/settings-connections.spec.ts` (six buttons without any app, steps, Connect opens once the runner reports the app).
- Provider pages and menu names were checked against the providers' documentation, not by creating apps. Asana's documentation asks for `https` callback addresses, so a local one may be refused; Notion may refuse one too.
- Not yet done: creating an app at each provider and signing in with it.

## Installer on the Bash of macOS (#165) — 2026-12-24

- Found by Oguz on a Mac: `VERSION?: unbound variable`, because Bash 3.2 there counted the first byte of an ellipsis as part of the variable name. Reproduced on Linux with a Latin-1 locale; the script is plain ASCII now and `tests/crewfloor-cli.test.ts` keeps it so.
- By hand on Linux x64: a whole install and a second run under Bash 3.2.57, and an install under the Latin-1 locale that showed the error.
- On macOS 26.6.2 (Apple M4, Docker 29.9.1), from a scratch release: install in 12 s, start in 22 s with a warm build cache, account, status, doctor, config, backup, update with the account kept, a second install run, stop and uninstall all passed.
- That run showed `uninstall` also removing images of another copy, because Compose's `--rmi local` goes by project label. It now removes its three image names only.
- Not yet done: a Mac without a build cache or without Node, and WSL2.

## Ready-made images for an install (#165, part 2) — 2026-12-24

- Automated: `tests/crewfloor-cli.test.ts` (pulled once per release and again after an update or a prune, build when one image is missing, a clone always builds).
- By hand on Linux x64: with no public images the installer said so and built them; with the pull simulated by local tags, an update started on those images without a build, and uninstall removed them.
- Not yet done: a real run of the two-architecture `Images` workflow, and a real pull from GHCR.

## One-command install and the crewfloor command (#165, part 1) — 2026-12-24

- Automated: `tests/crewfloor-cli.test.ts` (newest release by number without pre-releases, preflight messages, another checkout and busy ports, a reused runner pid, settings kept and returned, launcher, argument errors, a truncated `install.sh` runs nothing); `tests/browser/auth.spec.ts` (setup token from the address, removed from the address bar).
- By hand on Linux x64 in a cloud container, with a scratch release repository and image builds patched for its proxy: install from a pipe, account from the prefilled page, update with a backup and the account and `.env` kept, backup and restore, stop, busy port, runs in progress, uninstall, reinstall without any Node on the PATH (private Node downloaded, account back), installer over an older install, `--delete-data`, missing Git, Docker not reachable, wrong Node checksum.
- Not yet done: macOS, WSL2, arm64, a clean machine, and the public address with a real release.

## Deliverable files on a task (#159) — 2026-12-22

- Automated: `tests/deliverables.test.ts` (type from content, HTML and SVG never open, names, path, symlink, `.env`, credential and size refusals, upload request), `tests/deliverables-integration.test.ts` (versions, same content, parallel upload, limits, headers, changes to a session or a comment, workflow hold, release, run again, stop, parallel branch), `tests/browser/deliverables.spec.ts` (open, approve, request changes, Mark as done).
- Not yet done: a live run where a real agent calls `add_deliverable` and continues after requested changes.

## New project from scratch, part 2: the CEO starts it (#158) — 2026-12-22

- Automated: `tests/ceo-start.test.ts` (hire names and task targets, one of tasks, goal or questions, thinking state), `tests/ceo-start-integration.test.ts` (one run per goal, one round of questions, double answer, hires and linked tasks together and in order, rollback when a hire or a task fails, blocked card and Try again), `tests/platform-mcp.test.ts` (tool arguments), `tests/browser/ceo-start.spec.ts` (question card, hire and plan card).
- Not yet done: a run with a real CEO model, for a non-code goal.

## New project from scratch, part 1 (#158) — 2026-12-22

- Automated: `tests/new-project.test.ts` (folder names, path rules, the two files, repeated command, refusals for existing folders, symlinks, missing parents and repositories; skill copies replaced or kept; a repository without a commit; in-place runs and their diff; the one-writer rule), `tests/new-project-integration.test.ts` (real API with a played runner: goal, refusal until ready, failure, retry, removal, foreign answers, duplicate path, `folder_busy`), `tests/browser/new-project.spec.ts`.
- Not yet done: a run by a real agent in a new project.

## Review and verification — 2026-09-14

### Non-paid release follow-up

Completed the outstanding focused UI/security/correctness review without provider execution. Fixed a durable authorization race: an approval resolution now locks and verifies the owning run before recording a decision or command, so a terminal run cannot receive a stale allow command; repeat identical decisions remain idempotent. Fixed `pnpm doctor` so command or API-health failures produce a failing exit status, honor `API_URL` and `CODEX_BIN`, and have deterministic regression coverage. Docker images now remove pnpm download metadata in the install layer; after clearing unused build cache, all three images built and the isolated stack started successfully instead of failing during layer extraction.

Passed: `pnpm typecheck`; `pnpm test` with 33 unit/protocol tests; 9 isolated PostgreSQL integration tests; `pnpm build`; `pnpm lint`; `pnpm format:check`; 4 Playwright tests against an isolated Docker stack; and runtime authentication, origin rejection, runner authentication, and SSE reconnect checks. No host runner or paid provider was used. The temporary verification stack used ports 4320/4321/54339 with its own retained volume.

Remaining: real Codex and Claude execution, Codex continuation, and provider-originated approval acceptance require an explicit usage warning; Codex is logged in and the Claude API key is configured, but neither was invoked in this pass. Global observation hooks are implemented and tested, but enabling them was blocked pending explicit user authorization for the persistent host-global change. Cursor/DeepSeek managed execution and Linear remain deferred. After the non-paid gates passed, the reviewed source/configuration/documentation/test set was captured in the repository's first local commit; secrets, local state, backups, dependencies, and test artifacts remain ignored.

At the start of the review the repository had no commits and the implementation was untracked. That review focused on API dispatch/events, runner execution, worktree protection and provider completion; the later non-paid follow-up above broadened the UI/security/correctness pass before the initial commit.

Fixed two reproduced defects: enqueueRun compared only launch fields and could reuse a key across different continuation sessions/worktrees; Codex treated every non-failed terminal notification as success, including interrupted/unknown turns. It now requires explicit completed status. User cancellation still maps to cancelled in the runner's existing catch path.

Passed: pnpm typecheck; pnpm test (23 tests, integration opt-in); pnpm test:integration (7 tests using agent_manager_review_test); pnpm build; pnpm lint; pnpm test:e2e (3 tests). Browser checks used the built web app and API against the isolated test database, with no worker or host runner and all launch requests intercepted. The launch test now creates a project fixture and selects by accessible role/name. Generated next-env.d.ts is excluded from Prettier because Next regenerates it during builds.

Docker Desktop/PostgreSQL were started for verification. Temporary API/web test servers are stopped after checks. Test records remain only in agent_manager_review_test. Existing .local live-check artifacts were not used as proof of current behavior.

## Docker and recovery acceptance — 2026-09-14

Built and started Docker web/API/worker/PostgreSQL under the separate `agent-manager-verification` Compose project, with its own volume and ports 4320/4321/54339. Existing application data was not used for recovery tests. The native verification runner used a temporary non-Git project and the deterministic Codex protocol fixture; no paid provider execution occurred.

Passed: queued work survives worker downtime; worker SIGKILL/restart leaves exactly one launch command; runner SIGKILL during an active fixture turn reconciles to interrupted, retains its workspace lock, completes the durable command, and starts the provider fixture exactly once. Restarting with an already-delivered event in the outbox drains it without duplication. Authentication/origin checks and SSE cursor reconnect also passed.

Found and fixed a restore defect in scripts/local.mjs: pg_dump --clean tries to drop inherited pg-boss partition constraints before their parent, failing on an existing database even though scratch restoration succeeds. Restore now drops the owned pgboss schema before loading the dump, resets the dump's empty search_path, and applies recovery updates in the same psql transaction with ON_ERROR_STOP and -X. Two replacements preserved 2 runs, 4 events, and 8 partition inheritance links; uncertain runs, pending/accepted commands, unresolved approvals, enabled schedules, known managed session states, and runner heartbeat were cleared as intended. Injected SQL failure rolled back, preserving an additional pre-restore task and all queue partitions.

Local reproduction harnesses are ignored scratch files at `.local/verification/check.mjs` and `.local/verification/restore-check.mjs`; the latter uses the generated fixture backup. These are session evidence, not permanent automated regression tests. The first harness reproduced the original failure before the fix; the second verified replacement and rollback afterward.

Final gates passed: pnpm typecheck; pnpm test (23 unit/protocol tests); pnpm test:integration (7 tests in agent_manager_acceptance_test on the isolated PostgreSQL instance); pnpm build; pnpm lint; pnpm format:check; pnpm test:e2e (3 tests against the restored Docker stack, with launch requests intercepted). Verification runner processes were stopped. Temporary verification containers/network are removed after checks; their isolated database volume and ignored evidence files are retained. The original agent-manager PostgreSQL service remains running.

Next: live Codex/Claude execution, continuation and real approval flows remain unverified in this pass; warn about provider usage before running them. Broader UI/security review remains outstanding. Cursor/DeepSeek and Linear remain deferred. See TASKS.md for delivery status.

Token preference: focused reads, short evidence summaries, no broad rereads or paid provider smoke tests by default. Warn before substantial expansion; never invent exact usage counts.

## User documentation — 2026-09-14

Added `docs/USER_GUIDE.md`, linked from README, with setup and interface walkthroughs checked against `manager.tsx`, shared validation, API run/task behavior, workspace preparation, and local scripts. Calls out manual prompt entry for linked tasks, committed Git starting points, non-Git retry behavior, observation-only sessions, and review before integration. This is documentation evidence, not a live-provider or full-runtime acceptance check.

Documentation pass verification: local guide links and heading targets resolve; formatting passes for all four edited Markdown files. `pnpm typecheck`, `pnpm test` (23 passed, 7 opt-in integration tests skipped), and `pnpm build` pass. No application behavior changed; database, browser, and live-provider checks were not rerun.

## Global local-agent observation — 2026-09-14

Implemented opt-in, all-project observation for Claude Code, Codex CLI, and Cursor. The native runner installs additive global hooks while preserving existing provider settings and writing backups before changes. Hook payloads are reduced to session metadata, status, project path, provider/model, and activity names; prompts, tool inputs, tool output, transcripts, and credentials are not retained. Observed folders do not become authorized execution roots, and external sessions remain observation-only.

The API persists deduplicated, ordered activity history and prevents older or lower-confidence evidence from replacing current hook evidence. The dashboard includes local agents on Overview and Agents, freshness-aware status, project paths, activity history, and controls in Settings. Codex history discovery remains a fallback; live hooks provide current progress for all three providers. Cursor managed execution and DeepSeek remain deferred.

Verification passed before handoff: `pnpm typecheck`; `pnpm test` (31 tests); isolated PostgreSQL `pnpm test:integration` (8 tests); `pnpm build`; `pnpm lint`; and `pnpm test:e2e` (4 browser tests). Global hooks had not yet been enabled on the host when the implementation session was interrupted.

## Readability adjustment — 2026-09-14

The shared web stylesheet now adds a centralized 3px boost to every explicit interface font size. This raises the dominant 9–13px UI range to 12–16px without changing application behavior or the established type hierarchy. `pnpm --filter @agent-manager/web typecheck`, `pnpm --filter @agent-manager/web build`, and all 4 Playwright browser tests pass, including responsive navigation.

The initially running Docker container still served the prior CSS bundle, so the source edit was not visible. Rebuilding first failed because Docker's internal disk was full; pruning 21.5GB of unused build cache (no containers, volumes, or application data) allowed the web-only image rebuild and container replacement to complete. The live app now serves a new CSS bundle containing `--font-size-boost:3px` and calculated font sizes.

## Local-agent detail and task visibility — 2026-09-14

Claude Code global observation now retains the documented `last_assistant_message` only for Stop, SubagentStop, and StopFailure events. The runner applies credential redaction, persists the text with the bounded 30-event session activity history, and the expanded agent row renders it. Prompts, tool arguments/results, and transcript files remain excluded. External Claude hooks do not expose token-level deltas, so messages arrive at response boundaries.

The Tasks board derives read-only cards from fresh external hook sessions without creating or mutating PostgreSQL task records. Running sessions map to In progress, approval/error/interruption states to Blocked, and idle responses to Ready for review; unknown and stale observations are omitted. Each card links to the expanded agent detail.

Passed: typecheck; 34 unit/protocol tests; 9 isolated PostgreSQL integration tests; production build; lint; formatting; and all 4 browser tests against the rebuilt local stack. The temporary test database was removed, and the native runner was restarted on the updated source. No provider call was made.

## CLI-first provider execution — 2026-09-15

Managed execution now prefers installed provider CLIs and reserves SDK APIs for actions a CLI cannot perform. Codex continues through its installed CLI App Server protocol. Claude now runs the installed CLI directly with bidirectional stream-json/control messages for launch, continuation, streaming output, permission decisions, subagent status, reported usage, and cancellation. Existing CLI login is supported; a host API key remains optional. The direct Claude Agent SDK dependency was removed. No database or durable-event format changed, so rollback is limited to restoring the prior adapter and dependency.

Deterministic child-process protocol fixtures verify Claude success, approval denial, subagent events, reported usage, credential filtering, and uncertain EOF without calling a provider. Passed: `pnpm typecheck`; `pnpm test` with 33 passed and 9 opt-in integration tests skipped; `pnpm lint`; and `pnpm build`. Installed Claude CLI 2.1.272 accepted the required stream/control flags without starting a model run. The local stack was rebuilt, the old idle runner was gracefully recycled after confirming zero active runs, and the new runner is healthy. Real provider execution remains pending the explicit usage warning required by the live-acceptance task.

## Authorized live acceptance and host observation — 2026-09-15

After explicit authorization, enabled and verified additive global observation hooks for Claude Code, Codex CLI, and Cursor. The provider configuration files contain the Agent Manager hooks and runner state records all three providers as enabled; existing configurations remain merged and the implementation creates backups before changing prior files.

Real Codex launch/write-isolation passed with 20 persisted events, an isolated worktree, the exact requested file, an unchanged source checkout, and a retained provider session. Real continuation passed while reusing that session and worktree. Authentication, origin rejection, runner authentication, and SSE cursor resume also passed.

At the end of the accepted Codex continuation, the provider reported cumulative usage of 67,019 total tokens: 66,920 input, 99 output, and 42,496 cached input tokens. This is provider-reported session usage rather than an invented per-command estimate. The interrupted Claude attempts emitted no final usage event.

The first real Claude attempt exposed a CLI 2.1.272 compatibility requirement: `--print` with stream-json output also requires `--verbose`. The adapter now supplies the flag and the deterministic CLI fixture enforces it; focused adapter tests and workspace typecheck pass. After gracefully recycling the idle runner, Claude reached a real provider-originated write approval. No user decision arrived before the three-minute harness deadline, so the harness requested cancellation and did not replay the uncertain run.

A second fresh attempt (`c6e8a52c-a918-404b-9a77-ff4cbc8f8397`) again reached the real write approval and remained there for the full harness window. It was then cancelled safely with its session, worktree, tool, approval, and artifact events persisted; it emitted no provider usage event. Claude acceptance remains open and should be retried only while the user is ready to resolve the approval promptly in Agent Manager.

A third attempt (`76d170bc-08bb-48f7-b219-f79e80f81524`) behaved the same way after the user was directed to the top-right bell and asked to refresh the dashboard if necessary. The persisted run is cancelled with session, message, tool, approval, artifact, and terminal status events and zero usage events. Do not launch another live attempt until the approval inbox is visibly open and ready for an immediate decision.

With the approval inbox open, the next Claude attempt (`20ccaf26-e58f-497b-a0cb-e9372fffeadd`) received an explicit **Allow once** decision and passed. Its 12 persisted events include the session, tool request and result, approval, provider messages, usage, artifact, and completed status. Verification confirmed the retained session, isolated worktree, exact `verification.txt` contents, and unchanged source checkout. Live provider acceptance is complete.

Claude reported $0.12722525 total cost for the accepted run. The final usage event reports 4 input, 164 output, 17,845 cache-read, and 18,111 cache-creation tokens for Claude Opus 5, plus 929 input and 12 output tokens for Claude Haiku 4.5 in the provider's model breakdown. These values are preserved as provider-reported data; the earlier cancelled attempts emitted no final usage event.

## Plugin MCP servers under strict mode (#159) — 2026-12-02

Free spike, no model call: Agent SDK 0.3.330 `query` with a streaming prompt that never yields, a fake API key and a dead base URL, a local test plugin whose `.mcp.json` declares one stdio server, read back with `mcpServerStatus()`. With `strictMcpConfig: true` the plugin's server was absent (empty list), confirming the issue. Passing it in `mcpServers` as `plugin_spikeplug_echo` gave `status: connected`, `source: dynamic`, tool `ping`. Without strict mode Claude Code started it natively as `plugin:spikeplug:echo` (`source: plugin`) and also started the user's claude.ai connectors, which is why strict stays on. A SessionStart hook of the same plugin saw `CLAUDE_PLUGIN_DATA=<plugins>/data/spikeplug-inline`. Not checked live: the tool name the model sees (`mcp__plugin_<plugin>_<server>__<tool>`, from Claude Code's naming rule) and a full CLI run.

## Measured doctor rules (#145b) — 2026-12-04

Local gate and `pnpm test:integration` (214/214 on a `_test` database) passed. The Codex tool item shape (`mcpToolCall` with `server`) was read from `codex app-server generate-ts`, not from a live Codex run. A read-only `doctorReport()` on the development database returned only `no-run-cap` findings, so no measured rule has been seen firing on real runs; they are covered by seeded runs. Not checked: Claude `Skill` tool input on a live run, `pnpm test:e2e` (no screen change), `claude-md-long` (not built).

## Sealed connection keys (#219a) — 2026-12-07

Local gate passed; `pnpm test:integration` 234/234 on a fresh `_test` database; `0037_sealed_connections` down then up applied cleanly. `tests/sealed-credentials.test.ts` seals with the browser code (WebCrypto `sealSecret()`) and opens with the runner code (`node:crypto`): round trip, wrong key id, another runner key, tampered ciphertext, malformed envelope, damaged key file without quoting it, control-plane refs refused. `tests/credentials-integration.test.ts` posts a sealed connection, replaces the key, launches a run and builds a `task-source-sync` command, opens both on the runner side, refuses a launch after a key rotation, and finds no plaintext in any table (commands and events, which is what SSE streams), API responses, run input or console output. `pnpm test:e2e` on `settings-connections`, `settings-trackers` and `batches`: the pasted key never appears in any browser request body. Not checked: a real provider call or tracker sync with a pasted key (paid or account-bound), the full e2e suite.

## Test connection (#219b) — 2026-12-07

Local gate passed; `pnpm test:integration` 239/239 on a fresh `_test` database (rollback suites take `0038_connection_test` down and up again). `tests/connection-test.test.ts` fakes `fetch` per provider: URL, auth header, `redirect: 'manual'`, a timeout signal, the label, GitHub scopes only when sent, the OpenRouter base URL, a 401 per provider, a 302 and a 500 without the body, an unexpected reply, a network failure that quotes the key (redacted, one line), a missing host variable and a missing Jira task source (no request), and a sealed key opened with the runner key. `tests/connection-test-integration.test.ts`: one pending command per connection with the reference or ciphertext only, label and redacted error stored, cleared on edit, a late result for the old key or another connection's command dropped, Jira site and email from a task source, local sign-in refused. `pnpm test:e2e` on `settings-connections` (Test, a runner-style answer, cleared after edit). Not checked: any real provider (paid or account-bound), the full e2e suite (#227).

## Tracker comments, read side (#220a) — 2026-12-07

Local gate passed (`pnpm test` 903 passed, 242 skipped (the integration cases)); `pnpm test:integration` 242/242 on a fresh `_test` database, none skipped (the rollback suites take `0039_task_comments` down and up again). Adapters against synthetic fake HTTP (not recorded): GitHub last-two-pages read by the issue's `comments` count, Jira `orderBy=-created` with a page capped below `maxResults` and the `crewfloor` property, Linear `after` paging in either order, Asana comment stories only, Notion `start_cursor`; the 100 cap, `truncated`, own markers (stripped), edited times and author fallbacks. `tests/task-sources-integration.test.ts`: two passes store each thread once, a Crewfloor result comment stays one row with `origin = crewfloor`, an active task's thread is re-read when nothing else changed and an edit lands, a failed read keeps the stored rows and names the task in `last_error`, a truncated thread deletes nothing and a complete one marks the missing comment, a Linear comment is recognised by its outbox-derived id, `read_task` returns the quoted thread. `tests/task-comments.test.ts`: a body or author cannot close the wrapper or leave the quote. `pnpm exec playwright test --workers=1`: 90 passed, 1 skipped, 3 failed, the known #227 failures (approvals.spec.ts:183, chat.spec.ts:39, voice.spec.ts:31); the new `task-comments.spec.ts` shows a thread in the drawer with Markdown rendered and raw HTML not rendered. Provider docs (checked 2026-12-07: docs.github.com/en/rest/issues/issues, support.atlassian.com/jira-software-cloud/docs/jql-fields, developers.asana.com/reference/gettasks, developers.notion.com/reference/page, Linear's schema text) do not say whether a new comment bumps an item's updated time, so only active tasks are guaranteed a fresh thread each pass. Not checked: any live tracker, Notion `display_name` on API version 2022-06-28, Linear's default comment order, Jira `comment/list` default page size (now sent as `maxResults=100`).

## Step reports and configurable conventions (#106) — 2026-12-16

Local gate passed: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test` (1214 passed, 382 skipped integration cases), `pnpm build`. `pnpm test:integration` 372/372 on a fresh `_test` database (`0068_step_reports` round-trips with the rollback suites; the roles upgrade test now ignores the `settings` row 0068 adds to an install with data). Playwright: `workflows.spec.ts` (status step with targets, review rule and own words saved as `on_outcome` / `review_if`), `batches.spec.ts` (a batch's own hold labels, preview text), `settings-policies.spec.ts` and `command-rules.spec.ts` pass. Not verified against a live provider: Claude Code's structured output in `--input-format stream-json` mode is exercised only with the fixture CLI and a fake SDK stream (`--json-schema` / `outputFormat`, the `StructuredOutput` call hidden, `structured_output` recorded, `error_max_structured_output_retries` kept as a completed run); a live check needs `pnpm test:live` with a configured provider.

## Unattended steps: no question tool, refusal limit (#109) — 2026-12-16

Local gate passed: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test` (1223 passed, 383 skipped integration cases), `pnpm build`. `pnpm test:integration` 373/373 on a fresh `_test` database (`0069_workflow_max_denials` round-trips with the rollback suites). `tests/unattended-denials.test.ts`: the budget aborts at its limit and ignores later refusals, an attended run counts nothing, `describeAction()` (command cut to 120 characters), `withPermissions()` reports a `deny` and an unattended `ask` but not an `allow` or an attended `ask`, `disallowedFor()` adds `AskUserQuestion` once and only when unattended, `deniedReport()` parses as a `blocked` step report (20 questions at most), `maxDenials` bounds. `tests/adapters.test.ts`: the CLI gets one `--disallowedTools WebFetch,AskUserQuestion` value. `tests/step-report.test.ts`: a `blocked` report escalates `agent_blocked` on `on_complete` steps too. `tests/workflow-advance-integration.test.ts`: an unattended step run carries `maxDenials: 5`, and a plain step whose run ends with the runner's denied report escalates with "Allow Bash: git push origin main?" in the error and the task blocked. Playwright `workflows.spec.ts`: the limit field appears only after **Run unattended** is checked and saves as `maxDenials`. Not verified against a live provider: the abort of a real Claude CLI or SDK run mid-turn when the limit is reached (the fixture CLI and fake SDK stream only), and Codex.

## Crewfloor denials as a Claude PreToolUse hook (#111, part 1) — 2026-12-16

Local gate passed: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test` (1225 passed, 383 skipped integration cases), `pnpm build`. No database or screen change. `tests/adapters.test.ts` with the fixture CLI: the adapter registers its hook through an `initialize` control request, and a Bash call that only the hook sees (as a project allow rule would leave it) is denied when the agent's push category is `deny` (error event, `onDenied`), denied by the always-denied guard with no agent permissions, and left alone when allowed; this test fails on the previous code, which sent no `initialize`. `tests/claude-sdk.test.ts`: the SDK hook has no matcher, denies a denied push and a denied Write, passes allowed, unclassified and platform tools, and the run env has `CLAUDE_CODE_DISABLE_CRON=1`; the MCP grant tests pass unchanged. Claude Code 2.1.348 (no credentials) answers the adapter's `initialize` with hooks, alongside `--permission-prompt-tool stdio`, with `control_response` `success`. Not verified: the pinned CLI 2.1.272, and a real `.claude/settings.json` allow rule end to end with a model call.

## Unattended Claude runs: native controls and auto review (#111, part 2) — 2026-12-16

Local gate passed: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test` (1229 passed, 384 skipped integration cases), `pnpm build`. `pnpm test:integration` 374/374 on a fresh `_test` database (`0070_workflow_permission_review` round-trips). `tests/unattended-denials.test.ts`: an unattended hook allows an allowed Write, refuses a Bash `ask` and a denied push (both counted), passes unclassified tools; an attended hook answers only the denial; with `autoReview` an `ask` is left to Claude and a deny still holds; `permissionMode()` is `auto` only for unattended `autoReview`; `system/permission_denied` is recorded for an unattended run (classifier reason in the error) and skipped for hook denials and attended runs; `permissionReview` defaults to `deny`. `tests/adapters.test.ts`: an unattended CLI run gets `--permission-prompts none` and `--permission-mode default`, `auto` with `autoReview`, and attended runs neither. `tests/workflow-advance-integration.test.ts`: `autoReview` reaches the step input only for an unattended workflow with `permission_review = 'auto'`. Playwright `workflows.spec.ts`: **When an action needs approval** saves `permissionReview: 'auto'`. Not verified against a live provider: auto mode's classifier decisions, the shape of `permission_denied` for hook and `--permission-prompts none` denials (field names from the SDK 0.3.330 types), and the pinned CLI 2.1.272 with `--permission-prompts none`.

## Parallel workflow steps (#139) — 2026-12-20

Cloud container, PostgreSQL 16: `pnpm test` with `TEST_DATABASE_URL` (all suites, migrations round trip included) green. `tests/workflow-parallel-integration.test.ts` drives Develop → Checks [QA ‖ Security] → Review through `workflowTick()`: both branch runs start together, read-only (`write: deny`, `Edit`/`Write` disallowed, shared worktree), one ended branch does not move the workflow, the join hands both reports to Review under their headings, a failed branch goes back to Develop and the next visit runs both again, a blocked branch escalates with its questions and Continue runs only that branch, a crashed branch waits for the other and Try again reruns only it, one approval card releases both runs, and cancel returns both runs. `tests/workspace.test.ts` checks the shared folder lock (two readers together, never with a writer). Not yet run live against real agents.

## ACP agents, OpenCode live check (#114) — 2026-12-17

Oguz ran OpenCode 2.5.1 (Homebrew) through a local Crewfloor on his Mac, agent on an OpenRouter connection with `openrouter/deepseek/deepseek-chat`, Read and Write allowed, Run commands set to Ask. Passed: the run started in its own worktree; messages and tool calls streamed; the README edit ran without asking (left uncommitted in the worktree, as for every runtime); `ls` reached the approval inbox and went on after Approve; the diff and usage showed; Continue resumed the same session; Stop cancelled the run. `opencode debug config` showed 2.5.1 reads `OPENCODE_CONFIG_CONTENT`, normalises the v1 `permission` object into v2 `permissions` rules (`bash` → `shell`), and lists a project `opencode.json` rule before the inline one (so the inline rule is the later match). Not yet proven: that a project allow cannot run a call the run denies (needs a run with a project `opencode.json` allowing shell and the agent denying it), so ACP agents stay attended only. Follow-ups from the check: text after a tool call starts a new paragraph, and skill loads follow the read permission instead of asking.

## GitLab code host (#75) — 2026-12-21

- Automated: `tests/gitlab-host.test.ts` (merge gate and revert check against hand-written GitLab REST v4 replies: squash with `sha` guard, token host, `allow_failure`, running and missing checks, 409 / 405, already merged, closed, rebase refused, revert lookup), `tests/code-host.test.ts` (self-managed links and remotes, base URL rules), `tests/connection-test.test.ts` (GitLab `/api/v4/user`, `PRIVATE-TOKEN`), `tests/merge-gate-integration.test.ts` (credential order, self-managed connection, unknown server, connection for another server).
- Not yet done: a live merge on gitlab.com and on a self-managed GitLab. To do it: add a GitLab connection, pick it on a project whose `origin` is on GitLab, run a task whose step prints the merge request link, and check the merge commit, the run's artifact link, and (after reverting) the run's **Reverted** mark within an hour.

## Agents push with the connected account (#77, part 77b) — 2026-12-22

- Automated: `tests/run-code-host.test.ts` (`git credential fill` answered by the run's helper for GitLab and Bitbucket, the file follows a refresh, a second run does not end the first one's token, host tokens removed, `origin` on another server, cleanup), `tests/concurrency-integration.test.ts` (the launch payload carries an OAuth connection and no pasted token).
- Not yet done: a live run that pushes and opens a merge or pull request on GitLab and Bitbucket, and `glab` with the run's variables.

## Connect with GitLab and Bitbucket (#77, part 77a) — 2026-12-22

- Automated: `tests/code-host-oauth.test.ts` (sign-in on the configured GitLab server, refresh before a merge, Bearer header, revoke, a changed server address, Bitbucket with Basic auth), `tests/oauth-integration.test.ts` (GitLab address rule and stored address), `tests/merge-gate-integration.test.ts` (an OAuth connection reaches the merge command as one).
- Not yet done: live sign-ins, a merge and a two-hour refresh on GitLab and Bitbucket, including whether each accepts a local `http://127.0.0.1` callback.

## OAuth for Jira (#9, part 9c) — 2026-12-22

- Automated: `tests/jira-oauth.test.ts` (sign-in, rotated refresh, calls through Atlassian's gateway under the site's cloud id, a site the sign-in cannot use, project list, Test connection), `tests/tracker-wizard.test.ts` and `tests/task-sources-integration.test.ts` (account email needed only for an API token).
- Not yet done: a live sign-in, sync and status change with a real Atlassian app, and the wizard without the email field in the browser.

## OAuth for Asana and Notion (#9, part 9b) — 2026-12-22

- Automated: `tests/oauth.test.ts` (Asana scopes and PKCE, refresh token kept when the reply has none, revoke with the refresh token; Notion Basic auth without PKCE, tokens without expiry, error codes without the provider's text, revoke; client secrets kept from agents).
- Not yet done: live sign-ins with a real Asana app and a real public Notion integration, including whether Notion accepts a local `http://127.0.0.1` redirect URI, and the longer connection list in the browser.

## OAuth connections, core and Linear (#9, part 9a) — 2026-12-22

- Automated: `tests/oauth.test.ts` (PKCE challenge and one-time verifier, sealed tokens without readable content, one refresh for parallel and stale commands, refreshed tokens kept across a restart while the API is down, a failed refresh, revoke, the client secret kept from agents), `tests/oauth-integration.test.ts` (single-use state and 15-minute limit, denied sign-in, foreign authorize URL refused, refreshed tokens stored only for the same grant and only newer, reconnect, rename only, revoke on removal).
- Not yet done: a live sign-in, sync, 24-hour refresh and revoke with a real Linear app, and a look at the Connections page in the browser.

## Create GitHub App button (#8, part 8c) — 2026-12-21

- Automated: `tests/github-app-setup.test.ts` (manifest permissions, no webhook, callback URL, form action for a user and an organization, input rules; the runner conversion seals the PEM openable only with the runner key, sends no auth, keeps no client or webhook secret, explains a used code), `tests/github-app-setup-integration.test.ts` (state single-use and one-hour expiry, wrong state queues nothing, the runner answer creates a sealed connection once, an unknown command is ignored, a failure is shown).
- 2026-12-22, live: GitHub refused the first manifest from a local setup because it named an (inactive) webhook on 127.0.0.1; the manifest no longer names one.
- Not yet done: the rest of the real flow on github.com (create, come back, install) and a screenshot of the Connections page.

## GitHub App per-run token (#8, part 8b) — 2026-12-21

- Automated: `tests/run-github.test.ts` (one-repository token with the run permissions, bot identity looked up with the installation token, no host token in the env, `git credential fill` answered by the run helper, refresh into the 0600 file, every token revoked and the folder deleted on close and on a failed start, git config appended after the host's), `tests/concurrency-integration.test.ts` (the launch payload carries the project's App connection and no token connection).
- Not yet done: a live run that pushes and opens a pull request as the App's bot, and checking that GitHub refuses the token after the run.

## GitHub App connection (#8, part 8a) — 2026-12-21

- Automated: `tests/github-app.test.ts` (JWT claims and RS256 signature against a generated key, installation lookup and per-repository token with only the asked permissions, cache and expiry margin, not-installed message, redirects not followed, revoke, repository listing, schema rule for the App ID, Test connection via `/app`), `tests/merge-gate-integration.test.ts` (a project's App connection reaches the runner with its kind and App ID).
- Not yet done: a live merge, revert check and Issues sync with a real GitHub App.

## Bitbucket Cloud code host (#76) — 2026-12-21

- Automated: `tests/bitbucket-host.test.ts` (merge gate and revert check against hand-written Bitbucket 2.0 replies: short-hash head, head re-read before the merge, build statuses by name or key, 202 task-status polling and give-up, status URL outside the API refused, declined, rebase refused, 4xx reason), `tests/connection-test.test.ts`, `tests/merge-gate-integration.test.ts` (host `BITBUCKET_TOKEN` and project connection).
- Not yet done: a live merge on Bitbucket Cloud, and checking the Test connection call (`/2.0/repositories?role=member`) with an access token and with a personal API token.
