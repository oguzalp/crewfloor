---
title: Install Crewfloor
description: What you need and the steps to get Crewfloor running on your computer.
---

You paste one command into a terminal once. After that, you use Crewfloor in your browser.

Crewfloor works on macOS and Linux, and is used most on macOS. On Windows it needs [WSL2](https://learn.microsoft.com/windows/wsl/install), a Linux system inside Windows: install that first and do every step inside it. We have not tested Windows yet.

## 1. Get what you need

| You need                                      | What it is for                                                                                                            |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| [Docker](https://docs.docker.com/get-docker/) | Runs Crewfloor's own services. On a Mac, install Docker Desktop. Open it and leave it running.                            |
| [Git](https://git-scm.com/downloads)          | Downloads Crewfloor and keeps track of changes in your projects. On a Mac, run `xcode-select --install` if it is missing. |
| An AI account                                 | Does the thinking. See the next step.                                                                                     |

## 2. Choose an AI account

One is enough to start. You can add more later.

| Choose                                                                  | If you                                                                      |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [Claude Code](https://code.claude.com/docs), signed in on this computer | already use Claude Code. Agents use your own sign-in.                       |
| An Anthropic API key                                                    | want to pay for what you use.                                               |
| [Codex](https://github.com/openai/codex), signed in on this computer    | already use Codex.                                                          |
| An [OpenRouter](https://openrouter.ai/) key                             | want other models, or agents that write and research but don't touch files. |

:::tip
The CEO agent, which plans work for you, uses OpenRouter unless you change it. Without an OpenRouter key, open **Agents**, select the CEO and pick another runtime.
:::

## 3. Install Crewfloor

Open a terminal, paste this line and press Enter:

```sh
curl -fsSL https://oguzalp.github.io/crewfloor/install.sh | bash
```

It downloads Crewfloor into a folder named `.crewfloor` in your home folder, starts it and opens your browser. It never asks for your computer's password. You can [read the script](https://github.com/oguzalp/crewfloor/blob/main/scripts/install.sh) before you run it.

The first start takes a few minutes, because Docker builds the app.

At the end you also have a `crewfloor` command, which [starts, stops and updates the app](../maintenance/). If the installer prints a line that starts with `export PATH`, add that line to the file it names and open a new terminal. Without it, your terminal doesn't find the command.

:::note
Want to change Crewfloor's own code? Use the steps for a [clone](https://github.com/oguzalp/crewfloor#from-a-clone) instead.
:::

## 4. Create your account

Your browser opens [http://127.0.0.1:4311](http://127.0.0.1:4311) with a setup token already filled in. Choose a username and a password of at least 12 characters.

If the token is missing, run `crewfloor start`. It prints the token until an account exists. You need it only this once. The account lives on your computer.

## 5. Connect your AI account

1. Open **Settings → Runtimes**. Check that the runner is online and that it found the tools you installed, such as Claude Code.
2. If you use a key, open **Settings → Connections** and select **Add connection**.
3. Give it a name, pick the kind, paste your key into **Secret** and save.
4. Select **Test** on the new row to check that the key works.

If you use Claude Code or Codex with your own sign-in, you don't have to paste a key. [Connect an AI account](../ai-accounts/) has the steps for each one.

:::note
Your browser encrypts the key before it leaves the page. Only the runner on your computer can read it, and Crewfloor never shows it again.
:::

## It works when

You are signed in, and **Settings → Runtimes** says the runner is online. Next, [do your first task](../first-task/).

If something went wrong, see [Troubleshooting](../troubleshooting/).
