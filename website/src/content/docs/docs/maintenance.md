---
title: Start, stop, update, back up
description: The few commands you need after installing.
---

Run these in a terminal, in any folder.

| You want to                                   | Run                 |
| --------------------------------------------- | ------------------- |
| Start Crewfloor                               | `crewfloor start`   |
| Stop it (your data is kept)                   | `crewfloor stop`    |
| Start it again after you changed its settings | `crewfloor restart` |
| Open it in your browser                       | `crewfloor open`    |
| See what is running                           | `crewfloor status`  |
| Check that all is well                        | `crewfloor doctor`  |
| Make a backup                                 | `crewfloor backup`  |
| Find the settings file                        | `crewfloor config`  |

After you restart your computer, open Docker, then run `crewfloor start`.

`stop` and `restart` refuse while an agent is working, because they would cut it off. Add `--force` if you want that.

If you run Crewfloor from a clone, use [its own commands](https://github.com/oguzalp/crewfloor#from-a-clone) instead.

## Update

Wait until no agent is working. Then:

```sh
crewfloor update
```

It makes a backup first and moves to the newest release. If it stops halfway, run it again. You can't go back to an older release.

## Back up

**Settings → Backup & restore** has a **Back up now** button. `crewfloor backup` does the same. The files go to `.crewfloor/app/backups` in your home folder.

A backup holds your tasks, agents, runs and settings. It does not hold these, so copy them to a safe place too:

- the settings file. `crewfloor config` shows where it is.
- `.crewfloor/runner-key` in your home folder. Without it, you have to paste your keys again.

Both are secret. Don't put them anywhere others can see.

## Restore

In **Settings → Backup & restore**, pick a file and select **Restore…**. This replaces everything you have now, so make a fresh backup first. Schedules are paused afterwards, so you can check them before they run.

If the app doesn't open, use the terminal. `crewfloor restore` lists your backups, and this restores one:

```sh
crewfloor restore name-of-the-backup --confirm
```

## Forgot your password

```sh
cd ~/.crewfloor/app
docker compose exec api pnpm --filter @crewfloor/api reset-password your-username
```

It asks for a new password twice and signs you out everywhere. You don't see the password while you type.

## Remove Crewfloor

```sh
crewfloor uninstall
```

This keeps your settings, backups and database, so installing again brings everything back. To delete those too, run `crewfloor uninstall --delete-data`. That can't be undone.

Either way, work that agents left in `.crewfloor/worktrees` in your home folder stays there.
