# Crewfloor engineering instructions

## Start here

- Read CLAUDE.md for working memory. Delivery status live in GitHub Issues (oguzalp/crewfloor, milestones F0–F4); start with `start-work-item` skill.
- Read docs/README.md, follow reading order (PRODUCT, ARCHITECTURE, DESIGN, ROADMAP, DECISIONS) before planning change. Keep docs true in same PR that change behaviour.
- Search docs/VERIFICATION.md only for history relevant to current task. Do not load all.
- TypeScript pnpm workspace: apps/web (Next.js), apps/api (Express + worker), apps/runner (host), packages/shared.

## Architecture and safety

- PostgreSQL = product source of truth. GitHub Issues track development. TASKS.md = history.
- Provider credentials stay on host. Never commit secrets or print credentials.
- Preserve external agent settings and existing work. Imported skills = editable copies.
- External sessions observation-only. Unknown status not completion.
- Commands and events idempotent. Never replay uncertain coding execution.
- Respect provider permissions. Worktrees = change isolation, not security sandboxes.
- Keep stable instructions separate from dynamic context. Load skills and memory selectively.
- Report actual provider usage. Do not invent token counts, cache hits, or connectivity.

## Error handling

- For every new function doing I/O (database, network, process, file, parse), name failure before writing: what throws, who sees it, what state left behind. Say so in PR if answer is "propagates to `errorHandler`".
- Let errors propagate to boundary that handles them: Express routes to `apps/api/src/errors.ts`, worker jobs to pg-boss retry, runner commands to command loop. Do not catch just to log or rethrow.
- Catch where one failure must not stop independent work: per item in loop, per source, per run, per command. One bad record never roll back or block others. Keep it out of shared transaction.
- Background or host-side work failure (sync, runner command, scheduled job) must be stored on owning row (`last_error`, redacted, with timestamp or attempt count) so UI can show it. Never swallow silently.
- Validate untrusted input (HTTP bodies, runner results, tracker and provider responses, config) with shared zod schemas at boundary. Do not cast with `String(x)` or `as`.
- Apply `redact()` to any error text stored or returned.
- Retries bounded and idempotent (key or attempt cap). Uncertain coding execution never retried (see above).
- Add test for failure path, not only happy path.

## Verification

- pnpm typecheck; pnpm test; pnpm build.
- Start PostgreSQL, run pnpm test:integration for database behavior.
- Website changes (`website/`, its own pnpm project): `cd website && pnpm install && pnpm build`, which also checks links.
- pnpm test:e2e check browser flows. pnpm test:live use configured providers, can incur usage.
- Report evidence and limitations on GitHub issue and in PR. File follow-ups as new issues.
- UI actions must use real APIs. Fixture data belong in tests only.

## Agent team and hand-offs

Claude Code agents in `.claude/agents/` do development work. Main session = orchestrator. Development and implementation run on Opus. Keep loop short: build, run gate locally, open PR.

| Agent                | Model | Does                                                                                                   | Never                                  |
| -------------------- | ----- | ------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| `solution-architect` | Opus  | Writes the solution for an issue in `.review/scope-<n>.md`; Oguz approves it                           | Edits code, starts implementation      |
| `senior-developer`   | Opus  | Builds an approved scope on the issue branch with tests until the gate is green; fixes review findings | Pushes to `main`, merges, widens scope |
| `qa-engineer`        | Opus  | Off by default (token cost). Only when Oguz asks: reviews the PR and posts one GitHub review           | Edits code, approves, merges           |

Every agent end reply with `## Hand-off` block (`to`, `action`, `issue`, `input`, `next`). Orchestrator read it, spawn named agent with exactly that input, or stop and ask Oguz when `to: oguz`. Any agent may hand work to any other (example: developer send design question to architect, QA engineer send design flaw back to architect). Hand-offs pass files under `.review/`, not conversation.

Web research outside repository go through **Tavily** MCP server (`.mcp.json`, server `tavily`): `tavily_search`, `tavily_extract`, `tavily_research`. `WebSearch` / `WebFetch` stay available as fallback. Cite URLs used.

Default flow: `solution-architect` → **Oguz approves** → `senior-developer` → local gate green → PR → **Oguz reviews and merges**. Small, fully specified issue may skip architect. GitHub CI does not run on PRs (manual `workflow_dispatch` only), so local gate (`pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm build`, plus `test:integration` / `test:e2e` when relevant) must pass before `gh pr create`. No automatic QA review.
