---
name: close-work-item
description: Definition of done for a finished Crewfloor GitHub issue — quality gate, acceptance criteria walked one by one, docs, Conventional Commits on the issue branch, a PR into main that closes the issue, and a report. Use when an issue is code-complete, or when the user says "finish this up", "close the issue", "ship it", "wrap up".
---

# Close a work item

An uncommitted working tree is not done. An issue without a PR and a report is not done.

## 1. Gate (local, before the PR)

GitHub CI no longer runs on PRs, so this local run is the gate. Run it before `gh pr create` and paste the result into the PR body.

```bash
pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm build
```

Database changed → also `pnpm test:integration` (PostgreSQL running). A screen or browser flow changed → also `pnpm test:e2e`. Never run `pnpm test:live` without telling Oguz first: it uses paid providers.

By inspection of the diff:

- [ ] Tests for the new behaviour, happy and failure paths.
- [ ] Commands and events idempotent; uncertain coding runs never replayed.
- [ ] No credential, token, prompt body or customer code in logs, API responses or the database.
- [ ] Provider credentials stay on the host runner, never in Docker or the API.
- [ ] Usage numbers come from the provider; nothing invented.
- [ ] Functions ≲50 lines, files ≲200 lines; UI uses real APIs, fixtures only in tests.

Red gate → fix it; never open a PR on a red gate. Genuinely blocked → leave the issue open with a comment naming the blocker.

## 2. Walk the acceptance criteria

For each criterion in the issue: ✅ met (test, command output or screenshot) or ❌ not met (why). Unchecked means not met.

## 3. Docs

- `docs/USER_GUIDE.md` for anything a user can see or do: how to use it and how to check it works.
- `README.md` / `CONTRIBUTING.md` when setup or workflow changed.
- A load-bearing decision gets an ADR in `docs/adr/NNN-title.md`.

## 4. Commit, push, PR

- On the issue branch `<n>-<slug>`. Never commit or push to `main`; never merge your own PR.
- Conventional Commits, small and single-purpose, body `Refs #<n>`.
- `git status` clean afterwards (local agent files excepted). Never `--no-verify`.

```bash
git push -u origin HEAD
gh pr create --base main --title "feat(web): design tokens and theme (#12)" --body-file .review/pr-body.md
```

- Title: Conventional Commit + `(#<n>)` — it becomes the squash commit.
- Body follows `.github/pull_request_template.md` and starts with `Closes #<n>`, with the acceptance-criteria walk and the gate result.
- `main` moved and the PR conflicts: `git fetch && git rebase origin/main && git push --force-with-lease` (your own branch only).

## 4b. Review

No automatic QA review: the `qa-engineer` agent is off by default because it costs too many tokens. Spawn it only when Oguz explicitly asks ("review PR #n", "security review"). Oguz reviews the PR; findings go to `senior-developer` on the same branch, re-run the gate locally, push. Never merge: Oguz merges.

## 5. Report

Comment on the issue: PR link, what changed in two or three lines, each criterion ✅/❌ with evidence, gate result, anything to verify by hand. File follow-ups as new issues in the right milestone and link them. Oguz reviews and squash-merges; the PR closes the issue.

Then say in chat: issue, PR link, what shipped, gate result, what is left, and the next issue in order (or what it waits on).
