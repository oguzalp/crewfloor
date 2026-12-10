---
title: Open-source readiness: license, contributing guide, security policy, personal data
labels: type:chore,area:repo
---

## Why

Crewfloor will be published as open source. Before the repository goes public it needs a license, contribution and security guidance, and none of Oguz's personal notes or machine-specific files.

## Depends on

Rename agent-manager to Crewfloor. Needs Oguz's decision on the license (MIT or Apache-2.0).

## Scope — in

- `LICENSE` (Oguz chooses MIT or Apache-2.0), `CONTRIBUTING.md` (setup, branch and PR flow, gate), `SECURITY.md` (how to report a vulnerability privately), `CODE_OF_CONDUCT.md`.
- Remove from the tracked tree: `dashboard.html`, `memory/` (personal working notes), `.codex/hooks.json`, `.cursor/rules/project.mdc` if they contain machine-specific paths; move anything still useful into `docs/`.
- Remove personal references (names, home-directory paths, `Europe/Berlin` as a hard-coded default — keep it as a configurable default from the browser's time zone).
- `.gitignore`: `.claude/settings.local.json`, `.claude/worktrees/`, `.review/`, `.remember/`.
- Decide whether history must be rewritten before going public: scan all commits for secrets and personal data (`gitleaks` or `trufflehog`); record the result in the issue.

## Scope — out

- Making the repository public (a separate decision after F0).
- Marketing site and docs site.

## Technical shape

Root-level Markdown files; a short "Development" section in README pointing to CONTRIBUTING.

## Acceptance criteria

- [ ] LICENSE present and named in `package.json` `license` fields.
- [ ] CONTRIBUTING, SECURITY and CODE_OF_CONDUCT present and linked from README.
- [ ] `git ls-files` contains no personal notes, no absolute home paths and no generated dashboards.
- [ ] A secret scan over the full history is clean, or the findings and the chosen fix (rotate, rewrite) are recorded on this issue.

## Tests

`grep -rn "/Users/" $(git ls-files)` returns nothing; secret scanner output attached to the PR.
