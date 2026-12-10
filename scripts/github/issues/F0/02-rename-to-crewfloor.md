---
title: Rename agent-manager to Crewfloor
labels: type:chore,area:repo
---

## Why

The product is now Crewfloor. Package names, Docker services, scripts, docs and UI strings still say Agent Manager, which will confuse contributors and leak into published artifacts.

## Depends on

Freeze the classic UI as v0-classic and rename the default branch to main

## Scope — in

- Workspace packages `@agent-manager/*` → `@crewfloor/*` (api, runner, web, shared) and every import, filter and script that names them.
- Root `package.json` name, `compose.yaml` project/service names, Dockerfile labels, `scripts/*.mjs` messages.
- README, `docs/USER_GUIDE.md`, `CLAUDE.md`, `AGENTS.md`, UI title and product strings.
- Local state paths: keep reading the old `.local/` layout; new state goes under the same `.local/` (no data migration needed).
- Database name: new installs use `crewfloor`; an existing `agent_manager` database keeps working through `DATABASE_URL`.

## Scope — out

- Visual redesign (Design tokens, New app shell issues).
- Renaming the local folder `~/Projects/agent-manager` (Oguz's choice, does not affect the repo).

## Technical shape

Search-and-replace guided by `grep -rn "agent-manager\|Agent Manager\|agent_manager"` excluding `node_modules`, `.next`, `pnpm-lock.yaml`; then `pnpm install` to regenerate the lockfile.

## Acceptance criteria

- [ ] No `agent-manager`, `Agent Manager` or `@agent-manager/` remains outside git history, the lockfile's resolved URLs, and the `v0-classic` tag.
- [ ] `pnpm install && pnpm typecheck && pnpm test && pnpm build` pass.
- [ ] `pnpm setup` on a fresh clone and `pnpm start:local` bring the stack up as `crewfloor`.
- [ ] An existing local install keeps its data after the rename (documented upgrade note in README).

## Tests

Existing unit, integration and browser suites, unchanged except for renamed identifiers.
