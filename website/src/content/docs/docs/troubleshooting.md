---
title: Troubleshooting
description: Common problems and how to fix them.
---

Start with this command. It checks Docker, the app, the runner and your AI tools:

```sh
crewfloor doctor
```

## "crewfloor: command not found"

Your terminal doesn't know where the command is. Run `~/.local/bin/crewfloor status`. If that works, add this line to `~/.zshrc` (Mac) or `~/.bashrc` (most Linux systems) and open a new terminal:

```sh
export PATH="$HOME/.local/bin:$PATH"
```

## "Crewfloor was not installed"

The rest of that message says what is missing. Most often Docker is not running: open it, wait until it is ready and run the install command again. Running it twice does no harm.

## The page doesn't open

Open Docker and wait until it is running. Then run `crewfloor start` and open [http://127.0.0.1:4311](http://127.0.0.1:4311).

## It says "Host runner offline"

The runner starts your agents. Run `crewfloor start` again. If it stays offline, run `crewfloor logs runner` to see what is wrong.

## I can't sign in

Use the username and password you chose, not the setup token. If you forgot the password, [reset it](../maintenance/#forgot-your-password).

## My agent doesn't start

Open its run. It says what it waits for. Most often:

- two other runs are working, and this one waits for its turn,
- another run waits for your approval, or
- a budget is used up.

## Claude or Codex can't sign in

Check that the tool works without Crewfloor. For Claude, run `claude auth status`. Sign in again if needed, then restart Crewfloor.

If Claude's sign-in keeps ending, create one that lasts longer. Run `claude setup-token` and add this line to the settings file, which `crewfloor config` finds for you:

```sh
CLAUDE_CODE_OAUTH_TOKEN=paste-the-token-here
```

Leave `ANTHROPIC_API_KEY` empty in that file, because it comes first. Then run `crewfloor restart`.

## The CEO doesn't make a plan

The CEO uses OpenRouter at first. Add an OpenRouter key in **Settings → Connections**, or open **Agents**, select the CEO and choose another runtime.

## "Project is outside PROJECT_ROOTS"

The folder isn't in a place Crewfloor may use. [Allow the folder](../projects/#folders-crewfloor-may-use).

## It stopped at the usage limit

Your Claude subscription has a limit for every 5 hours and every week. The run tells you when it resets. Steps of a workflow continue by themselves after that. Other runs you start again.

## A run says "Interrupted"

It was cut off before it finished. Look at its files first, then continue or retry. Crewfloor never repeats it by itself, because the work may be half done.

## Still stuck?

`crewfloor logs` shows what the app and the runner are doing. Press **Ctrl+C** to leave it.

Then [open an issue](https://github.com/oguzalp/crewfloor/issues) and say what you did, what you expected and what happened. Remove keys and private code first.
