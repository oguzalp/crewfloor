---
title: Freeze the classic UI as v0-classic and rename the default branch to main
labels: manual,type:chore,area:repo
---

## Why

The web UI is about to be replaced. Today's working UI must stay reachable until the new one reaches feature parity, and every later branch and PR should target `main` like the rest of Oguz's repos.

## Depends on

none

## Scope — in

- Tag the current `master` head as `v0-classic` and push the tag.
- Rename the default branch `master` → `main` on GitHub (Settings → Branches). Update the local clone.
- Branch protection on `main`: PR required, no force-push, no direct push.

## Scope — out

- Any code change. Removing the classic UI happens after parity (F1).

## Technical shape

```bash
git tag v0-classic && git push origin v0-classic
git branch -m master main && git fetch origin && git branch -u origin/main main
git remote set-head origin -a
```

## Acceptance criteria

- [ ] `v0-classic` tag exists on GitHub and points at the last pre-Crewfloor commit.
- [ ] Default branch is `main`; `master` no longer exists remotely.
- [ ] Pushing directly to `main` is rejected.

## Tests

Manual: `git ls-remote --tags origin`, `git ls-remote --heads origin`, and a rejected test push.
