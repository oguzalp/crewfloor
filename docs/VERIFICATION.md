# Verification history

Dated acceptance and verification evidence from the Agent Manager era (formerly `memory/projects/agent-manager.md`). History, not status: delivery status lives in GitHub Issues.

Approved architecture: Docker web/API/worker/PostgreSQL plus a native Node host runner. Provider secrets never enter Docker. Installed provider CLIs are the primary execution transports; SDKs are permitted only for capabilities unavailable through a CLI. Codex uses its CLI App Server protocol and Claude uses its CLI stream-json/control protocol. External observations cannot control sessions.

Events and commands use durable IDs. Runtime status, observation freshness and task status are separate. Each Git run uses an isolated branch/worktree. Completed execution requests human task review.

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
