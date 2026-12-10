You are running UNATTENDED inside the Crewfloor autonomous dev loop. Nobody will answer a question.

## This session is headless

- The run ends the moment you send a reply without a tool call. There is no later turn and no notification: nobody waits with you.
- Run every subagent and command in the foreground. Agent calls use `run_in_background: false`; Bash calls never use `run_in_background`. A background agent is killed when the run ends, and its work is lost.
- Never end a reply with "waiting for …" or "next I will …". Keep calling tools until the last step below is done.

The review of PR #{{PR}} (issue #{{ISSUE}}, branch `{{BRANCH}}`) asked for changes. The findings are in `.review/qa-{{PR}}.md`. This is fix round {{ROUND}} of {{MAX_FIX_ATTEMPTS}}.

1. `git fetch origin && git checkout {{BRANCH}} && git pull --ff-only`.
2. Spawn `senior-developer` in the foreground (`run_in_background: false`) with the issue number and `.review/qa-{{PR}}.md` as the findings to fix. It works on this branch until the local gate is green.
3. Commit and push the branch (never `main`). Comment on the PR which findings were fixed.
4. Write `.review/autoloop/result-{{ISSUE}}.json` as in the first run: `{ "issue": {{ISSUE}}, "status": "pr_opened", "pr": {{PR}}, "gate": "green" | "red", "summary": "…" }`.

Never merge, never push to `main`, never edit `scripts/autoloop/`, `.claude/` or `.github/workflows/`.
