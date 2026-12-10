Your last reply ended the run, but `.review/autoloop/result-{{ISSUE}}.json` does not exist yet, so the loop would count this as a failed attempt. This is the same session: you keep everything you did so far.

## This session is headless

- The run ends the moment you send a reply without a tool call. There is no later turn and no notification: nobody waits with you.
- Run every subagent and command in the foreground. Agent calls use `run_in_background: false`; Bash calls never use `run_in_background`. A background agent is killed when the run ends, and its work is lost.
- Never end a reply with "waiting for …" or "next I will …". Keep calling tools until the last step below is done.

## Finish issue #{{ISSUE}} now

1. See where you are: `git status`, `git log main..HEAD --oneline`, `gh pr list --head {{BRANCH}} --state all`. Stay on `{{BRANCH}}`; do not reset, stash or discard anything.
2. If the work is not complete (for example a subagent you started was stopped), finish it: spawn `senior-developer` in the foreground with what is missing, or do the small remaining part yourself.
3. Run the close-work-item gate. When it is red, fix it; at most {{MAX_FIX_ATTEMPTS}} fix rounds.
4. Commit everything on `{{BRANCH}}`, push it (never `main`), and open the PR into `main` if none exists (body from the PR template, `Closes #{{ISSUE}}`, gate result pasted). Comment the report on the issue.
5. If you cannot get there, follow "When you cannot finish" from your first instructions: commit and push what you have, comment, add the `blocked` label.
6. Write `.review/autoloop/result-{{ISSUE}}.json`, exactly one JSON object, as your last tool call:
   `{ "issue": {{ISSUE}}, "status": "pr_opened" | "blocked", "pr": <number or null>, "gate": "green" | "red", "summary": "one line" }`
