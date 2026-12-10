#!/usr/bin/env bash
# Sets up GitHub Issues for Crewfloor: labels, milestones F0–F4 and the F0 work items.
# Safe to re-run: existing labels are updated, existing milestones and issues are skipped.
#   Usage:  scripts/github/bootstrap.sh            (repo defaults to oguzalp/crewfloor)
#           REPO=owner/name scripts/github/bootstrap.sh
#           DRY_RUN=1 scripts/github/bootstrap.sh  (print what would happen, change nothing)
set -euo pipefail

REPO="${REPO:-oguzalp/crewfloor}"
DRY_RUN="${DRY_RUN:-0}"
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ "$DRY_RUN" != "1" ]; then
  command -v gh >/dev/null || { echo "GitHub CLI not found. Install it from https://cli.github.com and run: gh auth login"; exit 1; }
  gh auth status >/dev/null 2>&1 || { echo "GitHub CLI is not signed in. Run: gh auth login"; exit 1; }
fi
run() { if [ "$DRY_RUN" = "1" ]; then echo "  [dry-run] $*"; else "$@"; fi; }

echo "== Labels ($REPO)"
label() { run gh label create "$1" --repo "$REPO" --color "$2" --description "$3" --force >/dev/null; echo "  $1"; }
label "type:feat"     "2DD4BF" "New capability"
label "type:bug"      "F2616B" "Something does not work as documented"
label "type:chore"    "8D9BA2" "Tooling, docs, housekeeping"
label "area:web"      "60A5FA" "apps/web"
label "area:api"      "A78BFA" "apps/api and the worker"
label "area:runner"   "FB923C" "apps/runner and provider adapters"
label "area:db"       "FBBF24" "Schema and migrations"
label "area:repo"     "94A3B8" "Repository, CI, docs, licensing"
label "manual"        "F5B54A" "Oguz's action. Agents skip it."
label "needs-scoping" "C084FC" "Brief is coarse. Scope it and get approval before code."
label "blocked"       "B91C1C" "Waiting on another issue or a decision"
label "gate"          "2563EB" "Milestone exit check"

echo "== Milestones"
existing_ms=""
[ "$DRY_RUN" = "1" ] || existing_ms="$(gh api "repos/$REPO/milestones?state=all&per_page=100" --jq '.[].title')"
milestone() {
  if printf '%s\n' "$existing_ms" | grep -Fxq "$1"; then echo "  exists: $1"; return; fi
  run gh api "repos/$REPO/milestones" -f title="$1" -f description="$2" >/dev/null; echo "  created: $1"
}
milestone "F0 · Foundation" "Crewfloor rename, open-source readiness, CI, design tokens, new app shell, agent configuration schema, Claude runtime on the Agent SDK, per-run cost. Gate: one task runs end to end on the new runtime, its cost is recorded, and the new shell shows it."
milestone "F1 · Management core + live office" "Agents and subagents with models, local tasks + GitHub Issues + Linear adapters, skills and MCP registry, budgets, approvals, kill switch, settings; the 3D office on live data. Gate: a Developer agent finishes a local task within budget while you watch it in the office."
milestone "F2 · Autonomous flow" "Workflows and hand-offs, the platform MCP server, schedules and routines, calendar, CEO chat, agent templates, goals. Gate: a real issue goes Developer -> QA -> PR -> review -> merge."
milestone "F3 · Office polish + voice" "Office animations, TTS and push-to-talk, quality metrics, 2D mode, performance (60 fps, 50+ agents)."
milestone "F4 · Expansion + cloud" "Jira, Asana and Notion adapters, plugin install, auth and multiple workspaces, remote runners, inbound webhooks, deployment on a domain."

echo "== Issues"
create_issues() {
  local ms="$1" dir="$2" f title labels body tmp
  for f in "$dir"/*.md; do
    title="$(sed -n 's/^title: //p' "$f" | head -1)"
    labels="$(sed -n 's/^labels: //p' "$f" | head -1)"
    if [ -z "$title" ]; then echo "  skipped (no title): $f"; continue; fi
    if [ "$DRY_RUN" != "1" ] && gh issue list --repo "$REPO" --state all --limit 300 --json title --jq '.[].title' | grep -Fxq "$title"; then
      echo "  exists: $title"; continue
    fi
    tmp="$(mktemp)"; awk 'BEGIN{n=0} /^---[[:space:]]*$/{n++; next} n>=2' "$f" > "$tmp"
    run gh issue create --repo "$REPO" --title "$title" --body-file "$tmp" --label "$labels" --milestone "$ms" >/dev/null
    rm -f "$tmp"; echo "  created: $title"
  done
}
create_issues "F0 · Foundation" "$DIR/issues/F0"

cat <<MSG

Done. Optional: a Projects board with a Status column.
  gh auth refresh -s project
  gh project create --owner "${REPO%%/*}" --title "Crewfloor"
Then link the repo from the project's settings and add the "F0 · Foundation" issues.
MSG
