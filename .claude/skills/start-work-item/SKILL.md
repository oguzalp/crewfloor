---
name: start-work-item
description: Session-start ritual for the Crewfloor repo — check the checkout is clean on up-to-date main, pick the next open GitHub issue in the lowest open milestone (F0 → F4), load its brief, plan the smallest slice for approval, then cut a per-issue branch. Use at the start of any session, or when the user says "next task", "next issue", "what's next", "start #12".
---

# Start a work item (from GitHub Issues)

**Delivery status lives in GitHub Issues on `oguzalp/crewfloor` and nowhere else.** Milestones F0 → F4 are worked in order. Each issue carries the full brief: why, depends on, scope in/out, technical shape, acceptance criteria, tests. `TASKS.md` and `docs/VERIFICATION.md` are history, not status. Use the `gh` CLI; if it is missing or not signed in, stop and say so.

## 1. Checkout guard

```bash
pwd && git worktree list && git branch --show-current && git status --short
```

- Work in the main checkout, not a worktree. (Crewfloor uses worktrees for agent runs; development sessions do not.)
- Start from up-to-date `main`: `git checkout main && git pull`.
- On a leftover issue branch: `gh pr view`. Merged → switch to `main`, delete the branch. Open → it is in review; leave it. Unpushed commits → report and ask.
- Uncommitted project files mean an earlier session did not close: report them and ask before anything new.

## 2. Pick the issue

If the user named one (`#12`), use it. Otherwise:

```bash
gh issue list --repo oguzalp/crewfloor --state open --milestone "F0 · Foundation" --json number,title,labels,assignees
```

1. Take the lowest milestone that still has open issues; never skip ahead.
2. Skip issues labelled `manual` (Oguz's) and `gate` (run last). If a `manual` issue blocks everything left, stop and tell Oguz exactly what is waiting on him.
3. Respect **Depends on**: an issue whose dependency is not merged is not startable.
4. One issue in progress at a time (the one with an open branch or a "Started" comment).

Say which issue you picked and why, in one line.

## 3. Load the contract

1. `gh issue view <n> --comments` — every section and every comment.
2. `CLAUDE.md` and `AGENTS.md`.
3. Only the code and docs the issue names. If the issue contradicts `CLAUDE.md`, `AGENTS.md` or an ADR in `docs/adr/`, stop and ask.

## 4. Scope

- **`needs-scoping`, or anything beyond a small, fully specified change:** write the issue body and comments to `.review/brief-<n>.md` and spawn the **`solution-architect`** agent with the issue number and that file. It writes `.review/scope-<n>.md`. Show Oguz the summary and the open decisions and **wait for approval**. On approval, post the scope as an issue comment, update the issue body, remove `needs-scoping`, and continue.
- Too big for one slice: propose sub-issues (same template, same milestone) and create them only after Oguz agrees.
- Needing something the brief lists as out of scope: stop and comment instead of widening.

## 5. Plan, approve, branch

State the slice, the files, the tests and any ambiguity in a few sentences. **Get approval before feature code.** Then:

```bash
gh issue comment <n> --body "Started. Plan: …"
gh issue edit <n> --add-assignee @me
git checkout main && git pull && git checkout -b <n>-<slug>   # e.g. 12-design-tokens, slug ≤ 3 words
```

Then spawn the **`senior-developer`** agent with the issue number and the approved `.review/scope-<n>.md` (or the issue body for a small issue). It builds on this branch until the local gate is green. When it reports done, use `close-work-item` (local gate, then PR; no automatic QA review).

Follow the agents' `## Hand-off` blocks as described in `AGENTS.md` → _Agent team_.
