# Autonomous dev loop (proof of concept)

Start it in the morning, it works through the GitHub issues in build order, stop it with Ctrl+C.
Each issue runs in a **fresh, headless Claude Code session** (`claude -p`) on this machine, so the
local checks (Docker, `pnpm test:integration`, `pnpm test:e2e`, `pnpm start:local`) run inside the loop.

> Status: proof of concept for review. The project rules are unchanged: **Oguz merges PRs and
> approves scopes.** Review, auto-merge and auto-scope are ON by default (Oguz decision 2026-11-28); set `AUTOLOOP_REVIEW=0 AUTOLOOP_AUTO_MERGE=0 AUTOLOOP_AUTO_SCOPE=0` for the old manual mode.

## Try it safely first

```bash
scripts/autoloop/loop.sh --dry-run                                # queue + what it would do
AUTOLOOP_STRICT_MILESTONES=0 scripts/autoloop/loop.sh --dry-run   # same, past open gates
node scripts/autoloop/next-issue.mjs --explain                    # just the picker
```

Dry run reads GitHub, prints every open issue with its status (`startable`, `waiting on #34`,
`in review: PR #80`, `skip: gate`…) and the exact prompt it would send. It changes nothing.

## Run it

```bash
scripts/autoloop/loop.sh                       # defaults: 5 issues, 10 hours, review + auto-merge + auto-scope ON (set each to 0 to turn off)
AUTOLOOP_MAX_ISSUES=3 AUTOLOOP_MAX_BUDGET_USD=15 scripts/autoloop/loop.sh
```

Stop: **Ctrl+C** (stops now), or `touch .review/autoloop/STOP` (stops after the current issue).
Start again whenever you like: it resumes from GitHub (open PRs, `blocked` labels, existing
branches), not from local memory.

Prerequisites: `claude` and `gh` signed in, Docker running, and either a clean working tree or an
issue branch left behind by an earlier run (see "When a run stops early").

## How one round works

```
loop.sh ──► next-issue.mjs ──► claude -p (prompts/work.md) ──► result-<n>.json ──► loop.sh
  │           picks #n           start-work-item → senior-developer      │
  │                              → gate → PR (close-work-item)           ▼
  │                                                    PR open: wait for Oguz (default)
  │                                                    or review → merge (flags)
  └─ checks limits, clean main, STOP file; then the next issue
```

1. **Pick** (`next-issue.mjs`, plain code, no AI): lowest milestone first, then issue number.
   Skips `manual`, `gate`, `blocked`, `needs-scoping` (unless auto-scope), issues with an open PR,
   and issues whose `## Depends on` lists an issue that is still open.
2. **Work** (`prompts/work.md`): one `claude -p` session follows the repo's own
   `start-work-item` / `close-work-item` skills, with the approval steps pre-granted because
   nobody is there to answer. The `senior-developer` agent builds; the session runs the local gate,
   fixes at most `AUTOLOOP_MAX_FIX_ATTEMPTS` times, opens the PR and reports on the issue.
3. **Hand back**: the session must write `.review/autoloop/result-<n>.json`
   (`pr_opened` or `blocked`). That file is the contract between Claude and the script.
4. **Merge or wait**: by default the PR waits for Oguz and the loop moves on to the next startable
   issue. When everything left is waiting on PRs in review, it sleeps `AUTOLOOP_POLL_MINUTES` and
   looks again, so merging during the day lets it continue.

## When a run stops early

A headless `claude -p` exits as soon as its turn ends, and kills any background agent or shell with
it. On #43 the session started `senior-developer` in the background, replied "waiting for it to
finish" and the run ended: the agent was killed mid-work, no result file, no commit, no PR. Three
layers now handle that:

1. **Nothing runs in the background.** The loop exports `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`
   for its sessions, and every prompt tells Claude to run agents with `run_in_background: false`
   and never end a reply with "waiting for …".
2. **Resume the same session.** When a run ends without `result-<n>.json`, the loop resumes that
   session (`claude -p --resume <id>` with `prompts/finish.md`) up to `AUTOLOOP_MAX_NUDGES` times:
   it keeps its context and is asked to finish the gate, commit, push, open the PR and write the file.
3. **Continue on the branch.** If it still has no result, the work stays on the issue branch. At
   the next round, or the next start, the loop sees an issue branch with uncommitted changes or
   unpushed commits checked out and continues that issue there instead of refusing to start. It
   stops instead (and leaves the work alone) when the issue is closed, `blocked`, or already has
   an open PR. After `AUTOLOOP_MAX_ATTEMPTS` the issue is `blocked` as before.

## Guardrails

| Layer                         | What it does                                                                                                                                                                                                                                                                                                               |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `guard.mjs` (PreToolUse hook) | Blocks, for the session **and its subagents**: push to `main` (also a bare `git push` while on main), plain `--force`, `gh pr merge` and the merge API, `gh issue close`, `docker compose down -v` and volume deletes, `pnpm test:live`, `--no-verify`, edits to `scripts/autoloop/`, `.claude/` and `.github/workflows/`. |
| `settings.json`               | Loaded only for loop sessions (`--settings`), so normal sessions are unaffected. Adds the hook and a few `deny` rules.                                                                                                                                                                                                     |
| `--permission-mode auto`      | No permission prompts; auto mode still refuses risky actions on its own.                                                                                                                                                                                                                                                   |
| Limits                        | `AUTOLOOP_MAX_ISSUES`, `AUTOLOOP_MAX_HOURS`, optional `AUTOLOOP_MAX_BUDGET_USD` per run.                                                                                                                                                                                                                                   |
| Give up cleanly               | After `AUTOLOOP_MAX_ATTEMPTS` runs without a PR, or too many fix rounds, the issue gets the `blocked` label and a comment; the loop skips it from then on. Remove the label to retry.                                                                                                                                      |
| Merging                       | Claude can never merge. Only `loop.sh` can, and only with `AUTOLOOP_AUTO_MERGE=1` **and** `AUTOLOOP_REVIEW=1` and a `✅ Safe to merge` verdict (plus green CI with `AUTOLOOP_RUN_CI=1`).                                                                                                                                   |

Worth adding outside this PR: branch protection on `main` in GitHub, so even a bug here cannot push to it.

## Settings

| Variable                     | Default | Meaning                                                                                                                                             |
| ---------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTOLOOP_MAX_ISSUES`        | `5`     | Issues to work on per run                                                                                                                           |
| `AUTOLOOP_MAX_HOURS`         | `10`    | Wall-clock limit, checked between issues                                                                                                            |
| `AUTOLOOP_MAX_ATTEMPTS`      | `2`     | Runs per issue without a PR before `blocked`                                                                                                        |
| `AUTOLOOP_MAX_NUDGES`        | `2`     | Resumes of the same session when it ends without a result file                                                                                      |
| `AUTOLOOP_MAX_FIX_ATTEMPTS`  | `3`     | Gate or review fix rounds per issue                                                                                                                 |
| `AUTOLOOP_MAX_BUDGET_USD`    | off     | Cost cap per `claude -p` run (`--max-budget-usd`)                                                                                                   |
| `AUTOLOOP_POLL_MINUTES`      | `15`    | Sleep when everything left is in review                                                                                                             |
| `AUTOLOOP_STRICT_MILESTONES` | `1`     | `1`: never start F(n+1) while F(n) has open issues, gates included (as start-work-item says). `0`: move past open gates; `Depends on` still applies |
| `AUTOLOOP_PERMISSION_MODE`   | `auto`  | Passed to `--permission-mode`                                                                                                                       |
| `AUTOLOOP_REVIEW`            | `1`     | `1`: the `qa-engineer` agent reviews every PR (costs tokens; off by project rule)                                                                   |
| `AUTOLOOP_AUTO_MERGE`        | `1`     | `1`: `loop.sh` squash-merges after a ✅ review. Needs `AUTOLOOP_REVIEW=1`                                                                           |
| `AUTOLOOP_RUN_CI`            | `0`     | `1`: also run the manual `ci.yml` workflow and wait for green before merging                                                                        |
| `AUTOLOOP_AUTO_SCOPE`        | `1`     | `1`: pick `needs-scoping` issues too; `solution-architect` writes and posts the scope                                                               |

## Files

| File                                     | Role                                                                      |
| ---------------------------------------- | ------------------------------------------------------------------------- |
| `loop.sh`                                | The loop: limits, picking, running Claude, reading the result, merge path |
| `next-issue.mjs`                         | Deterministic issue picker; `--explain` prints the queue                  |
| `prompts/work.md`, `fix.md`, `review.md` | What each headless session is told (`{{KEY}}` placeholders)               |
| `prompts/finish.md`                      | Sent when resuming a session that ended without its result file           |
| `guard.mjs`, `settings.json`             | The hook and settings loaded only for loop sessions                       |
| `pretty.mjs`                             | Turns the JSON event stream into a short live log with the reported cost  |

Local output, all gitignored under `.review/autoloop/`: `loop.log`, `logs/<kind>-<n>-<time>.jsonl`
(the full session stream, for "what did it do?"), `result-<n>.json`, `attempts-<n>`.

## Why a shell loop and not a Stop hook

The other way is one long interactive session with a Stop hook that answers "next issue" every
time Claude tries to stop. We chose the shell loop because:

- **Fresh context per issue.** A day-long session fills its context with old issues and relies on
  compaction; a new `claude -p` per issue starts clean and cheap.
- **The rules live in code.** Picking, limits, retries and merging are in a script you can read,
  test and dry-run, instead of in instructions Claude has to keep following for hours.
- **Failure stays small.** A crash or a bad run ends one session; the next issue starts fresh.
- **Easy to stop.** Ctrl+C, or the STOP file, and nothing is half in memory.

The Stop hook variant is still useful when you want to watch and steer one interactive session;
it can be added later as a small `Stop` hook that runs `next-issue.mjs` and returns
`{"decision": "block", "reason": "Next: #<n> …"}`.

## Known limits of this PoC

- Not run against real issues yet; tested with `--dry-run` and with a fake `claude` binary.
- One issue at a time, in the main checkout (as the skills require); no parallel worktrees.
- `AUTOLOOP_MAX_HOURS` is checked between issues, so one long issue can overrun it; the per-run
  budget cap is the hard stop inside an issue.
- Branches of independent issues start from `main` without each other's unmerged PRs; issues that
  depend on each other wait for the merge through `Depends on`.
