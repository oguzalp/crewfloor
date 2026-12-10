---
title: F0 gate: one task end to end on the new runtime, cost recorded, visible in the new shell
labels: gate,type:chore
---

## Why

F0 is done when the foundation works together, not when its pieces merge separately.

## Depends on

All other F0 issues.

## Scope — in

On a fresh clone, following only README and CONTRIBUTING:

1. `pnpm setup`, `pnpm start:local`, sign in.
2. Create an agent (via API or seed) on the Claude Agent SDK with an API key connection.
3. Create a task and launch a run on a small test repository.
4. Watch it in the new shell: Activity panel, Runs, a permission approval.
5. Check the run's usage and cost via `/api/v1/usage`.

## Scope — out

Anything from F1.

## Acceptance criteria

- [ ] All five steps work on a fresh clone without undocumented steps.
- [ ] Cost recorded for the run matches the price book.
- [ ] CI is green on `main`.
- [ ] Findings that are not blockers are filed as F1 issues and linked here.

## Tests

The steps above, recorded in the issue with screenshots. This run costs a small amount of API usage.
