---
title: Projects
description: Start a new project, clone one from Git, or use a folder you already have.
---

A project is a folder that agents work in. Add one in **Settings → Projects** with **Add project**. There are three ways.

## Start something new

Choose **New project**, enter a name and say what you want to achieve. Crewfloor makes the folder for you.

If you wrote what you want to achieve, the CEO agent starts right away. It may ask you a few questions, then it shows a plan with the first tasks and the agents it would like to hire. Nothing is hired or created until you confirm the plan.

## Copy a project from Git

Choose **Clone from Git** and paste the repository's address. Under **Sign in with**, pick who reads the repository: the Git sign-in on your computer, or a GitHub, GitLab or Bitbucket connection.

Never put a password or token in the address. And only clone repositories you trust, because agents read the instructions inside them.

## Use a folder you have

Choose **Existing folder** and enter its full path. Adding a folder does not change anything in it.

## How agents work in a project

**In a Git project,** each run gets its own copy of the code, called a worktree. Your own files stay as they are. Two things follow from this:

- The copy starts from your last commit. Changes you have not committed are not in it.
- The copy has no installed packages. If your project needs a command first, such as `npm install`, open the project's settings and enter it as the **Setup command**. If the computer lacks a program for it, Crewfloor asks you and then installs it.

**In any other folder,** agents work directly on your files, and only one agent can write at a time. The same is true for projects you started with **New project**.

You can switch a Git project between the two with **Separate worktree per run** in its settings.

## Work with GitHub, GitLab or Bitbucket

Open the project's settings and pick your account under **Code host connection**. Agents can then [open pull requests](../pull-requests/). [How connections work](../connections/) shows how to add an account.

**Fetch before each run** makes every run start from the newest code on the server. It is on for projects you cloned here, and off for folders you added. Turn it on if others change the code too.

## Folders Crewfloor may use

Crewfloor only works in folders you allow. At first that is `Projects` in your home folder. To allow others:

1. Run `crewfloor config` in a terminal. It shows where the settings file is. Open that file in a text editor.
2. Change `PROJECT_ROOTS`. Separate folders with a comma, for example `PROJECT_ROOTS=~/Projects,~/Documents/writing`.
3. Wait until no agent is working, then run `crewfloor restart`.

## Put a project away

Open the project's settings and select **Archive project**. Its history stays, its workflows and schedules switch off, and it leaves every list. **Show archived** brings it back.
