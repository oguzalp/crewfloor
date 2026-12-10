#!/usr/bin/env bash
# Crewfloor autonomous dev loop (proof of concept). Read scripts/autoloop/README.md first.
#
#   scripts/autoloop/loop.sh --dry-run   # show the queue and the prompt; changes nothing
#   scripts/autoloop/loop.sh             # work until done, a limit is hit, or Ctrl+C
#
# One fresh `claude -p` session per issue. Everything durable (which issue is done, in
# review or blocked) lives in GitHub, so stopping and starting again is always safe.
# Written for the bash 3.2 that ships with macOS: no associative arrays, no mapfile.
set -uo pipefail

cd "$(git rev-parse --show-toplevel)" || exit 1
DIR=scripts/autoloop
STATE=.review/autoloop # .review/ is gitignored: local logs and per-issue results
mkdir -p "$STATE/logs"

# ---- Settings (environment variables, defaults are the safe ones) -------------------
MAX_ISSUES=${AUTOLOOP_MAX_ISSUES:-5}          # issues to finish in one run
MAX_HOURS=${AUTOLOOP_MAX_HOURS:-10}           # wall clock; checked between issues
MAX_ATTEMPTS=${AUTOLOOP_MAX_ATTEMPTS:-2}      # claude runs per issue before it gets `blocked`
MAX_FIX=${AUTOLOOP_MAX_FIX_ATTEMPTS:-3}       # gate / review fix rounds per issue
MAX_NUDGES=${AUTOLOOP_MAX_NUDGES:-2}          # resumes of the same session when it stops without a result file
BUDGET=${AUTOLOOP_MAX_BUDGET_USD:-}           # optional cost cap per claude run
POLL_MINUTES=${AUTOLOOP_POLL_MINUTES:-15}     # wait time when everything is in review
PERMISSION_MODE=${AUTOLOOP_PERMISSION_MODE:-auto}
AUTO_MERGE=${AUTOLOOP_AUTO_MERGE:-1}          # 1 = the script squash-merges (needs REVIEW=1)
REVIEW=${AUTOLOOP_REVIEW:-1}                  # 1 = qa-engineer reviews every PR (costs tokens)
RUN_CI=${AUTOLOOP_RUN_CI:-0}                  # 1 = also run the manual GitHub CI before merging
export AUTOLOOP_AUTO_SCOPE=${AUTOLOOP_AUTO_SCOPE:-1}  # 1 = architect scopes needs-scoping issues
# A headless `claude -p` exits when its turn ends, and kills any background agent or shell with it
# (issue #43 lost its senior-developer that way). Loop sessions run everything in the foreground.
export CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1
DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

# ---- Small helpers ------------------------------------------------------------------
log() { echo "[$(date '+%H:%M:%S')] $*" | tee -a "$STATE/loop.log"; }

# jget '<json>' 'issue.number' → prints the value (empty when missing)
jget() { node -e 'const v=process.argv[2].split(".").reduce((o,k)=>o?.[k],JSON.parse(process.argv[1]));console.log(v??"")' "$1" "$2"; }

# render prompts/work.md KEY=value ... → the template with every {{KEY}} replaced
render() {
  node -e 'let t=require("fs").readFileSync(process.argv[1],"utf8");
    for (const kv of process.argv.slice(2)) { const i=kv.indexOf("="); t=t.split(`{{${kv.slice(0,i)}}}`).join(kv.slice(i+1)); }
    process.stdout.write(t)' "$DIR/prompts/$1" "${@:2}"
}

# run_claude <log-name> <prompt> [extra claude args...] → live summary, full log in $STATE/logs
run_claude() {
  local name=$1 prompt=$2; shift 2
  local args=(-p "$prompt" --permission-mode "$PERMISSION_MODE" --settings "$DIR/settings.json"
    --output-format stream-json --verbose "$@")
  [ -n "$BUDGET" ] && args+=(--max-budget-usd "$BUDGET")
  LAST_LOG="$STATE/logs/$name-$(date +%Y%m%d-%H%M%S).jsonl"
  claude "${args[@]}" | tee "$LAST_LOG" | node "$DIR/pretty.mjs"
  return "${PIPESTATUS[0]}"
}

# session_id <jsonl-log> → the Claude session id of that run (empty when unknown)
session_id() {
  node -e 'let id="";for (const l of require("fs").readFileSync(process.argv[1],"utf8").split("\n")) {
    try { const e=JSON.parse(l); if (e.session_id && !e.parent_tool_use_id) id=e.session_id } catch {} }
    console.log(id)' "$1" 2>/dev/null
}

block_issue() { # <issue> <reason>
  log "Giving up on #$1: $2"
  gh issue edit "$1" --add-label blocked >/dev/null
  gh issue comment "$1" --body "Autonomous loop stopped working on this issue: $2. Remove the \`blocked\` label to let the loop try again." >/dev/null
}

attempts_file() { echo "$STATE/attempts-$1"; }
attempts() { cat "$(attempts_file "$1")" 2>/dev/null || echo 0; }

# ---- Checks before every issue ------------------------------------------------------
preflight() {
  command -v claude >/dev/null || { log "claude CLI not found"; exit 1; }
  gh api repos/oguzalp/crewfloor --silent 2>/dev/null || { log "gh cannot reach oguzalp/crewfloor (gh auth login?)"; exit 1; }
  if [ "$AUTO_MERGE" = 1 ] && [ "$REVIEW" != 1 ]; then
    log "AUTOLOOP_AUTO_MERGE=1 needs AUTOLOOP_REVIEW=1: nothing is merged without a review verdict."; exit 1
  fi
}

ensure_clean_main() {
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    log "Working tree on $(git branch --show-current) has uncommitted changes that belong to no issue branch. Commit or stash them, then start again."; exit 1
  fi
  git checkout -q main && git pull -q --ff-only || { log "Could not update main"; exit 1; }
}

# A run that stopped early leaves its work on the issue branch (uncommitted, or committed but not
# pushed). Continue that issue on that branch instead of refusing to start or switching to main.
# Prints a decision like next-issue.mjs --branch: work (continue it), stop (leftovers the loop must
# not touch) or none (nothing to continue: normal picking).
resume_decision() {
  local branch
  branch=$(git branch --show-current)
  case "$branch" in main | "") echo '{"action":"none"}'; return ;; esac
  if [ -z "$(git status --porcelain)" ] && [ "$(git rev-list --count main..HEAD 2>/dev/null || echo 0)" = 0 ]; then
    echo '{"action":"none"}'; return # clean and nothing new: normal picking switches to main
  fi
  node "$DIR/next-issue.mjs" --branch "$branch"
}

# ---- Merge path (only with AUTOLOOP_AUTO_MERGE=1) -----------------------------------
ci_green() { # <branch> → 0 when the manual CI workflow passes on that branch
  [ "$RUN_CI" = 1 ] || return 0
  gh workflow run ci.yml --ref "$1" >/dev/null || return 1
  sleep 15
  local id; id=$(gh run list --workflow ci.yml --branch "$1" --limit 1 --json databaseId --jq '.[0].databaseId')
  log "Waiting for CI run $id on $1"
  gh run watch "$id" --exit-status >/dev/null
}

review_verdict() { # <issue> <pr> → prints success | changes
  run_claude "review-$2" "$(render review.md ISSUE="$1" PR="$2")" --agent qa-engineer >&2
  if grep -q 'Verdict: ✅' ".review/qa-$2.md" 2>/dev/null; then echo success; else echo changes; fi
}

review_and_merge() { # <issue> <pr> <branch>
  local issue=$1 pr=$2 branch=$3 round=0 verdict
  if [ "$AUTO_MERGE" != 1 ]; then
    log "PR #$pr for #$issue is open and waits for Oguz's review and merge."; return
  fi
  while :; do
    verdict=$(review_verdict "$issue" "$pr")
    if [ "$verdict" = success ] && ci_green "$branch"; then
      log "Review ✅ and CI ok: squash-merging PR #$pr"
      gh pr merge "$pr" --squash --delete-branch && git checkout -q main && git pull -q --ff-only
      return
    fi
    round=$((round + 1))
    if [ "$round" -gt "$MAX_FIX" ]; then block_issue "$issue" "no ✅ review after $MAX_FIX fix rounds (PR #$pr)"; return; fi
    log "Review/CI not green for PR #$pr, fix round $round/$MAX_FIX"
    run_claude "fix-$issue" "$(render fix.md ISSUE="$issue" PR="$pr" BRANCH="$branch" ROUND="$round" MAX_FIX_ATTEMPTS="$MAX_FIX")"
  done
}

# ---- One issue ----------------------------------------------------------------------
work_prompt() { # <decision-json>
  local d=$1 n branch scope branch_note branch_cmd
  n=$(jget "$d" issue.number); branch=$(jget "$d" issue.branch)
  if [ "$(jget "$d" issue.local)" = true ]; then
    branch_note="checked out, with work from an earlier run that stopped early"
    branch_cmd="Stay on \`$branch\`: it is already checked out. Do not switch branches, reset, stash or discard anything. Read \`git status\`, \`git log main..HEAD\` and \`git diff\`, compare them with the scope, and continue from there; commit what is already good first"
  elif [ "$(jget "$d" issue.resume)" = true ]; then
    branch_note="exists from an earlier run: continue it"
    branch_cmd="\`git checkout main && git pull --ff-only && git checkout $branch && git pull --ff-only\` and continue from what is already there"
  else
    branch_note="new"; branch_cmd="\`git checkout main && git pull --ff-only && git checkout -b $branch\`"
  fi
  if [ "$(jget "$d" issue.needsScoping)" = true ]; then
    scope="The issue is labelled needs-scoping and Oguz enabled AUTOLOOP_AUTO_SCOPE=1: write the brief to \`.review/brief-$n.md\`, spawn \`solution-architect\`, post its scope as an issue comment that starts with \`<!-- crewfloor-scope -->\`, add the line \"Scope auto-approved by the autonomous loop (AUTOLOOP_AUTO_SCOPE=1)\", remove the \`needs-scoping\` label, then continue."
  else
    scope="The scope is already approved. Save the issue comment that starts with \`<!-- crewfloor-scope -->\` (newest one, if any) to \`.review/scope-$n.md\`; without one, the issue body is the contract."
  fi
  render work.md ISSUE="$n" TITLE="$(jget "$d" issue.title)" BRANCH="$branch" BRANCH_NOTE="$branch_note" \
    BRANCH_COMMAND="$branch_cmd" SCOPE_RULE="$scope" MAX_FIX_ATTEMPTS="$MAX_FIX"
}

work_issue() { # <decision-json>
  local d=$1 n branch result status pr
  n=$(jget "$d" issue.number); branch=$(jget "$d" issue.branch)
  echo $(($(attempts "$n") + 1)) >"$(attempts_file "$n")"
  log "━━ #$n $(jget "$d" issue.title) (attempt $(attempts "$n")/$MAX_ATTEMPTS)"
  rm -f "$STATE/result-$n.json"
  run_claude "issue-$n" "$(work_prompt "$d")"

  # The session stopped without the result file (it ended its turn early, e.g. "waiting for the
  # agent"). Resume the same session, with its context, and ask it to finish the job.
  local nudge=0 sid
  while [ ! -s "$STATE/result-$n.json" ] && [ "$nudge" -lt "$MAX_NUDGES" ]; do
    sid=$(session_id "$LAST_LOG")
    [ -n "$sid" ] || break
    nudge=$((nudge + 1))
    log "#$n stopped without a result file; resuming the same session to finish ($nudge/$MAX_NUDGES)"
    run_claude "issue-$n-resume" "$(render finish.md ISSUE="$n" BRANCH="$branch" MAX_FIX_ATTEMPTS="$MAX_FIX")" --resume "$sid"
  done

  result=$(cat "$STATE/result-$n.json" 2>/dev/null || echo '{}')
  status=$(jget "$result" status); pr=$(jget "$result" pr)
  if [ "$status" = pr_opened ] && [ -n "$pr" ]; then
    log "#$n → PR #$pr ($(jget "$result" summary))"
    rm -f "$(attempts_file "$n")"
    review_and_merge "$n" "$pr" "$branch"
  elif [ "$status" = blocked ]; then
    log "#$n is blocked (Claude labelled it): $(jget "$result" summary)"
  elif [ "$(attempts "$n")" -ge "$MAX_ATTEMPTS" ]; then
    block_issue "$n" "$MAX_ATTEMPTS runs ended without a PR (see $STATE/logs/issue-$n-*.jsonl)"
  else
    log "#$n ended without a result file; the next attempt continues on $branch."
  fi
}

# ---- Main loop ----------------------------------------------------------------------
trap 'echo; log "Stopped (Ctrl+C). Start again any time: progress lives in GitHub."; exit 130' INT
preflight
START=$(date +%s)
FINISHED=0
log "Loop started: max $MAX_ISSUES issues / $MAX_HOURS h, auto-merge=$AUTO_MERGE review=$REVIEW ci=$RUN_CI auto-scope=$AUTOLOOP_AUTO_SCOPE dry-run=$DRY_RUN"

while :; do
  if [ -f "$STATE/STOP" ]; then rm -f "$STATE/STOP"; log "STOP file found: stopping after the last issue."; break; fi
  if [ "$FINISHED" -ge "$MAX_ISSUES" ]; then log "Reached AUTOLOOP_MAX_ISSUES=$MAX_ISSUES."; break; fi
  if [ $(( ($(date +%s) - START) / 3600 )) -ge "$MAX_HOURS" ]; then log "Reached AUTOLOOP_MAX_HOURS=$MAX_HOURS."; break; fi

  decision=$(resume_decision) || exit 1
  case "$(jget "$decision" action)" in
    stop) log "Not starting: $(jget "$decision" reason)."; exit 1 ;;
    work) log "Continuing #$(jget "$decision" issue.number) on $(jget "$decision" issue.branch): an earlier run left work there." ;;
  esac
  if [ "$(jget "$decision" action)" = work ]; then
    : # continue the issue whose branch is checked out
  elif [ "$DRY_RUN" = 1 ]; then
    decision=$(node "$DIR/next-issue.mjs" --explain) || exit 1
  else
    ensure_clean_main
    decision=$(node "$DIR/next-issue.mjs") || exit 1
  fi
  action=$(jget "$decision" action)

  if [ "$action" = done ]; then log "Nothing left to do: $(jget "$decision" reason)"; break; fi
  if [ "$action" = wait ]; then
    [ "$DRY_RUN" = 1 ] && { log "Would wait $POLL_MINUTES min: $(jget "$decision" reason)"; break; }
    log "Waiting $POLL_MINUTES min: $(jget "$decision" reason)"; sleep $((POLL_MINUTES * 60)); continue
  fi

  if [ "$DRY_RUN" = 1 ]; then
    echo; echo "──── Prompt the loop would send for #$(jget "$decision" issue.number) ────"; work_prompt "$decision"
    echo "────"; echo "claude -p <prompt> --permission-mode $PERMISSION_MODE --settings $DIR/settings.json --output-format stream-json --verbose${BUDGET:+ --max-budget-usd $BUDGET}"
    break
  fi
  work_issue "$decision"
  FINISHED=$((FINISHED + 1))
done
log "Loop ended."
