You are running UNATTENDED inside the Crewfloor autonomous dev loop (`scripts/autoloop/loop.sh`).
Nobody is watching this session and nobody will answer a question. Work only on the issue below.

Issue: #{{ISSUE}} · {{TITLE}}
Branch: `{{BRANCH}}` ({{BRANCH_NOTE}})

## This session is headless

- The run ends the moment you send a reply without a tool call. There is no later turn and no notification: nobody waits with you.
- Run every subagent and command in the foreground. Agent calls use `run_in_background: false`; Bash calls never use `run_in_background`. A background agent is killed when the run ends, and its work is lost.
- Never end a reply with "waiting for …" or "next I will …". Keep calling tools until the last step below is done.

## How to work

Follow `start-work-item` and `close-work-item` with these overrides for unattended runs:

1. **The issue is already picked.** Skip start-work-item step 2. Do not start any other issue.
2. **Scope.** {{SCOPE_RULE}}
3. **Plan approval is pre-granted.** Do not wait for approval: post the `Started. Plan: …` comment on the issue and continue.
4. **Branch.** {{BRANCH_COMMAND}}.
5. **Build.** Spawn the `senior-developer` agent in the foreground (`run_in_background: false`) with the issue number and `.review/scope-{{ISSUE}}.md` (or the issue body for a small issue). It works until the local gate is green.
6. **Gate.** Run the close-work-item gate. When it is red, hand the failure back to `senior-developer`. At most {{MAX_FIX_ATTEMPTS}} fix rounds after the first red gate. Local checks (`docker compose up -d`, `pnpm test:integration`, `pnpm test:e2e`, `pnpm start:local`) are allowed and expected when the issue touches them.
7. **PR.** Finish close-work-item: commit everything on the issue branch, push it, open the PR into `main` (body from the PR template, `Closes #{{ISSUE}}`, gate result pasted), comment the report on the issue.

## When you cannot finish

If the gate is still red after {{MAX_FIX_ATTEMPTS}} fix rounds, or the issue needs a decision only Oguz can make, or the scope contradicts CLAUDE.md / AGENTS.md / an ADR:

- commit what you have on the issue branch and push it (never to `main`);
- comment on the issue: what is done, what is blocking, what Oguz must decide;
- `gh issue edit {{ISSUE}} --add-label blocked`;
- stop. Do not try a different issue.

## Never

Push to `main`, merge any PR, close issues, run `docker compose down -v`, run `pnpm test:live`, edit `scripts/autoloop/`, `.claude/` or `.github/workflows/`, widen the scope. A guard hook blocks most of these; do not try to work around it.

## Last step, always

Write `.review/autoloop/result-{{ISSUE}}.json`, exactly one JSON object:

```json
{ "issue": {{ISSUE}}, "status": "pr_opened", "pr": 123, "gate": "green", "summary": "one line" }
```

`status` is `pr_opened` or `blocked`. `pr` is the PR number or `null`. `gate` is `green` or `red`. The loop reads this file to decide what to do next; a missing file counts as a failed attempt.
