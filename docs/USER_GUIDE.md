# Crewfloor user guide

This is the full reference. New here? The [help pages](https://oguzalp.github.io/crewfloor/docs/) explain the same app in plain language.

Crewfloor helps you run Codex and Claude against local projects, follow their progress, handle permission requests, and review their work. It runs on your Mac and is designed for one user.

**Already installed?** Open [Crewfloor](http://127.0.0.1:4311), sign in, and follow [Your first task](#your-first-task).

This guide describes the interface implemented as of September 14, 2026. The application is still in development. See [current verification status](VERIFICATION.md) for tested workflows and remaining checks.

## Contents

- [Start and sign in](#start-and-sign-in)
- [Find your way around](#find-your-way-around)
- [Your first task](#your-first-task)
- [Follow a run and handle approvals](#follow-a-run-and-handle-approvals)
- [Review results and continue working](#review-results-and-continue-working)
- [Reuse instructions with agents and skills](#reuse-instructions-with-agents-and-skills)
- [Give agents apps](#give-agents-apps)
- [Give agents MCP servers](#give-agents-mcp-servers)
- [OpenRouter agents](#openrouter-agents)
- [ACP agents (OpenCode)](#acp-agents-opencode)
- [Schedule work](#schedule-work)
- [Run tasks through a workflow](#run-tasks-through-a-workflow)
- [Talk to the CEO](#talk-to-the-ceo)
- [Chat with an agent](#chat-with-an-agent)
- [Let agents act in Crewfloor](#let-agents-act-in-crewfloor)
- [Connect other agents](#connect-other-agents)
- [Observe sessions started elsewhere](#observe-sessions-started-elsewhere)
- [Usage and cost](#usage-and-cost)
- [Set budgets](#set-budgets)
- [Measure agent quality](#measure-agent-quality)
- [Import GitHub issues](#import-github-issues)
- [Import Linear issues](#import-linear-issues)
- [Import Jira issues](#import-jira-issues)
- [Import Asana tasks](#import-asana-tasks)
- [Import Notion pages](#import-notion-pages)
- [Get tracker changes in seconds](#get-tracker-changes-in-seconds)
- [Get notified outside the app](#get-notified-outside-the-app)
- [Hear your agents](#hear-your-agents)
- [Settings and everyday maintenance](#settings-and-everyday-maintenance)
- [Members and roles](#members-and-roles)
- [Run agents on other machines](#run-agents-on-other-machines)
- [Troubleshooting](#troubleshooting)

## Start and sign in

### First-time setup

The quickest way is the installer in the [README](../README.md#quick-start-your-own-machine). It needs only Docker and Git, opens the setup screen with the token filled in, and gives you the `crewfloor` command: skip to [the first sign-in](#first-sign-in). Where this guide names a `pnpm` command, an install has its own: `crewfloor start` for `pnpm start:local`, `crewfloor stop` for `pnpm stop:local`, `crewfloor restart` after changing `.env`, and `crewfloor config` shows where `.env` is.

To run from a clone instead, you need Docker Desktop running, Node.js 22.12 or newer, pnpm 11.10, Git, and the provider CLI configured on your Mac. Codex and Claude managed runs use the installed CLIs and can use their existing CLI login or host API-key configuration.

Run these commands in the Crewfloor application folder:

```sh
pnpm install
pnpm setup
```

Open the generated `.env` file locally and check these settings. It is a hidden file (its name starts with a dot): `ls -la` lists it, and **Cmd+Shift+.** shows it in the macOS Finder. A second clone on the same machine shares the first one's Docker project and database volume; stop the first one and add `DB_VOLUME=<name>_postgres-data` to the second clone's `.env` before its first start to keep the data apart.

| Setting             | What to do                                                                                                                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_TOKEN`         | One-time setup token: the app asks for it once, when you create your account.                                                                                                                   |
| `PROJECT_ROOTS`     | Set the parent directories where agents may work, separated by commas. The default is `~/Projects`.                                                                                             |
| `ANTHROPIC_API_KEY` | Optional host API key passed only to Claude. An agent's API-key connection names its own variable; the runner reads it at run start and fails the run, naming the connection, when it is unset. |
| `CODEX_BIN`         | Leave as `codex` unless your CLI needs an absolute executable path.                                                                                                                             |
| `CLAUDE_BIN`        | Leave as `claude` unless your CLI needs an absolute executable path.                                                                                                                            |
| `RUNNER_TOKEN`      | Keep the generated value private; it connects the host runner to the application.                                                                                                               |

Keep credentials in local configuration, out of prompts and Git. Provider calls use your configured provider account and can incur usage charges.

Start the application:

```sh
pnpm start:local
```

### First sign-in

Open [http://127.0.0.1:4311](http://127.0.0.1:4311). The first time, the setup screen asks for the setup token (`crewfloor start` prints it and opens the page with it filled in; in a clone it is `APP_TOKEN` in `.env`), a username and a password of at least 12 characters; after that you sign in with your username and password. An installation upgraded from a version that signed in with `APP_TOKEN` shows the setup screen once; your data stays as it was. Sessions end after 7 days without use and at the latest after 30 days. In **Settings → Account** you change your password and sign out other browsers; **Sign out** is in the top bar. The **host runner** is the background process that accesses your project folders and runs the providers. Look for **Host runner connected** on the radio icon at the bottom of the left rail (hover it).

In **Settings → Runtimes**, check that the runner is online and which runtimes it found: Claude Code CLI and Codex CLI (installed and tested versions), the pinned Claude Agent SDK version, OpenCode for ACP agents (optional: when it is missing, the first run that needs it offers to install it), and the project roots the runner accepts. Codex and Claude Code sign-in is checked when a run starts; a ready indicator alone does not verify login.

In **Settings → Connections**, add the connections your agents use. For an API key or token, choose a **Key source**:

- **Paste key** (default): paste the key into **Secret**. Your browser encrypts it to the host runner's own key before sending it, so Crewfloor's API and database only ever hold ciphertext. The key is never shown again; the row shows its last four characters. To change it, select **Edit** and paste a new one. The runner must be running when you paste.
- **Environment variable**: the connection holds only the **name** of a variable. Put `NAME=<key>` in the host `.env`, then restart the runner with `pnpm runner`.

**Or sign in with your own app.** The **Connect with …** buttons (Linear, Asana, Notion, Jira, GitLab, Bitbucket) use an app you create once at that service. Until it is set up, the button opens the steps: the page where you create the app, the callback address and permissions to enter there, and the two `.env` lines to fill in. After `crewfloor restart` (in a clone: `pnpm stop:local && pnpm start:local`) **Connect with …** in that window becomes active, and from then on the button goes straight to the sign-in. **Check it works:** after you approve, the new connection is in the list as **signed in with OAuth**.

Each row shows the runner's last report: **configured**, **missing** (launches with it are refused until you fix `.env` and restart the runner), **re-enter key** (the runner's key changed, see below) or **not checked yet**. Local sign-in connections are your own sign-in on the runner host. A connection cannot be removed while an active agent uses it; move those agents to another connection first.

**Keep a local sign-in from expiring.** A Claude Code sign-in made with `claude auth login` reaches a time limit, and runs then fail with "this login reached its time limit and cannot be renewed". For agents that run unattended, create a long-lived token once with `claude setup-token` (it uses your Claude subscription), put `CLAUDE_CODE_OAUTH_TOKEN=<token>` in the host `.env`, leave `ANTHROPIC_API_KEY` empty there (a host API key takes precedence over the token), and restart Crewfloor (`pnpm stop:local && pnpm start:local`). Runs on a **Claude local sign-in** connection then use the token. Keep it out of the repository and out of chat.

Select **Test** on an API-key connection to check it: the host runner asks the provider who the key belongs to and the row shows the account name (GitHub also lists the token's scopes when GitHub sends them), **Key accepted** for Anthropic and OpenRouter, which name no account, or a one-line error. A Jira connection needs a Jira task source that uses it first, because the site and email live there. Editing a connection clears the result; test again after a change.

### Return to the app later

If the services are stopped, run `pnpm start:local` from the application folder, then open the same address. After you update the code, `pnpm start:local` also restarts the host runner on the new version when it is idle; if runs are in progress it keeps the old one and tells you to restart after they finish. To stop the runner and services while preserving stored data:

```sh
pnpm stop:local
```

After changing host credentials or `PROJECT_ROOTS`, stop and restart the application so the runner loads the changes. Let active work finish before a routine restart.

## Find your way around

The left **rail** has one icon per section; hover an icon for its name. The **top bar** holds the project switcher, search (**⌘K**), the count of agents working, today's spend (recorded cost since local midnight; a `~` and amber text mean some usage is unpriced or unknown, so hover for details), the approvals bell, the theme button and **Stop all**. The right **side panel** has four tabs: **Activity** (live events), **Agent**, **Approvals** and **CEO** (plans from the command bar). Below 1100 px wide, open the side panel from the top-bar panel button.

| Section               | Use it to…                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Office**            | Tell the CEO what you want through the command bar (see [Talk to the CEO](#talk-to-the-ceo)); start with `@Name` for one agent. Switch between the **3D** office and an accessible **List** view with the toggle above the stage; the List opens by default when your browser asks for reduced motion or has no WebGL. When a workflow hands work to the next agent, the sender walks to that agent's desk and a task card flies over. A failed run makes the agent's monitor flicker red and the agent shake, then leaves a red ring around the desk until the agent starts a newer run or you open the agent (this browser remembers it). A finished run makes the agent sway, a merged pull request sends up a green ring and confetti, and a new agent's desk pops in with a burst in its department colour. When three or more agents of one workflow run hand work to each other within 10 minutes, they fade over to the Meeting table and return to their desks once the run goes quiet. The office lights follow your browser's own clock and time zone: day from 07:00 to 19:00, night otherwise; **Auto / Day / Night** above the stage overrides it in this browser. With reduced motion the desks just show the new state, red ring and team table included, and the lights switch without a blend. The 3D office draws only when something changes or moves: idle, paused and failed figures and guests stand still, and drawing stops while the office is off screen or the tab is hidden. To check speed, open `/office?bench=60`: it shows a built-in test floor (nothing is saved) with fps, median and p95 frame time and draw calls; the floor draws at most 25 of its 60 agents and 4 of its 10 guests. |
| **Tasks**             | Track outcomes from New through Ready for review to Done.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Runs**              | Launch agents, filter and search runs, and open a run's workspace.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Agents**            | Create and edit agents in the org chart and inspect managed sessions and subagents.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Workflows**         | Build step-by-step workflows, turn them on or off, and watch and cancel the tasks running them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Calendar**          | Create one-time or recurring runs, pause or delete them, and see scheduled runs. The week view arrives in F2.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Skills & Plugins**  | Create, import, and revise reusable Markdown instructions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Apps (MCP)**        | Connect apps such as Gmail, register MCP servers and choose which departments and agents may use each one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Budget**            | Set spending limits per agent, department, project or workspace, and the default per-run cap.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **External sessions** | Follow agents started in your terminal or editor, and turn local monitoring on or off.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Settings**          | Add projects, check providers, manage prices, policies and retention, and lock the workspace.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Press **⌘K** on Mac or **Ctrl+K** to open the command palette: jump to any section or launch an agent. Use the theme button to switch between dark and light modes. Your theme survives a reload, and each section has its own address, so reload and browser back and forward keep your place.

Choose your project once, in the **project switcher** in the top bar. This browser remembers it, and every page uses it:

- **Runs**, **Chat**, **Workflows** and **Calendar** list only that project's rows.
- **Tasks** hides other projects' goals and the tasks in them. Tasks without a goal always show, because a task has no project of its own.
- A new chat, run, schedule, goal, workflow, agent note or backlog run works in that project and does not ask for one. A goal's tasks always run in the goal's own project.

With **All projects** you see everything, and an action that needs one project asks for it. Approvals, Office, Agents and Budget always cover all projects. The switcher's **Add project** entry opens the same dialog as Settings.

**Stop all** opens a confirmation with two choices:

- **Pause queue** holds the queue: queued runs wait and due schedules do not start runs. Runs already running keep going, and a run already handed to the runner still starts; use Stop all to cancel those.
- **Stop all** pauses the queue and cancels every run that has not finished, including runs older than the ones shown. The message counts the runs cancelled, the runs signalled to stop, and any that failed. Cancelled runs are not restarted. A run the runner was no longer executing ends **interrupted**; review its worktree before you retry.

While the queue is paused, the top bar shows **Queue paused** and **Resume**. Resume releases only the global pause; agents and departments you paused yourself stay paused. Launches you make while paused are queued and wait.

To hold one agent, open it on **Agents** and use **Pause**, **Stop** or **Resume** in the editor footer. To hold a department, use the same controls on its column heading in the org chart. Stop asks for confirmation first. A held agent's card shows **Paused**; when its department or the whole queue holds it, its own Resume is disabled until you resume that broader pause.

Three terms help distinguish what you see:

- A **project** is a local folder where an agent works.
- A **task** describes an outcome you want. It can have several linked runs.
- A **run** is one execution attempt. A **session** is a provider conversation that may support follow-up runs.

## Your first task

### 1. Add a project

1. Open **Settings** and select **Add project**.
2. To start something new, stay on **New project**: enter a **Project name** and, if you like, **What do you want to achieve?**. Any kind of work fits: software, research, marketing. Then select **Create project**.
3. To clone a repository, choose **Clone from Git**, paste its **Repository address** and select **Clone repository**.
4. To use a folder you already have, choose **Existing folder**, enter a **Project name** and the folder's **Absolute path**, such as `/Users/you/Projects/my-app`, and select **Save**.

**A new project** (#158) gets a folder named after it in the first `PROJECT_ROOTS` entry; the dialog shows the path, and **Advanced** lets you change it (and the runner, when you have more than one). The runner makes the folder with two files: `AGENTS.md` with the name and what you want to achieve, and `CLAUDE.md`, which points Claude to it. Nothing else is added: agents, permissions and skills stay in Crewfloor, and `.claude/skills` or `.agents/skills` appears only when a run uses a library skill. What you want to achieve also becomes the project's first goal on **Tasks**. The row in **Settings → Projects** says **Making its folder…** until the runner is done. If it says **Failed**, the reason is below the path (for example, the folder already exists; Crewfloor never writes to a folder it did not make): fix it and select **Retry**, or select **Remove**. Runs are refused until the folder is there.

**The CEO starts it.** When you wrote what you want to achieve, the **CEO** tab opens, and once the folder is ready the CEO plans the first tasks. It may first ask 1 to 4 questions on a card: pick an option, write your own answer, or leave one empty to let the CEO decide, then select **Send answers**. It asks only once. The plan card then lists the tasks and, when none of your agents fit, the agents it wants to hire from the built-in templates. Rename or remove them, edit the tasks, and select **Hire … and create …**. Nothing is hired and no task exists before that, also in a project that creates CEO plans without asking. The tasks belong to the project's goal and run one after another in its folder; for software, the first one chooses the stack and sets up Git. **Undo** cancels tasks that have not started; hired agents stay on **Agents**. If the CEO cannot plan, for example without an OpenRouter connection, the project and goal are still there and the card says why: fix it and select **Try again**. To check it works: create a project with a non-code goal such as "publish one newsletter a week", answer the questions, confirm the plan and find its tasks under the goal on **Tasks**.

Runs of a new project work in its folder, one at a time; another run waits with "Waiting for the project folder". That stays so when an agent sets up Git in it, and runs then show a diff of what changed since they started. A remote repository is not needed. When you want runs side by side, or pull requests, connect a remote and turn on **Separate worktree per run** in the project's settings: each run then works on its own branch, which has to be merged. To check it works: create a project, wait for its **Settings** button, and launch a run that writes a file; the file is in the project's folder.

**A cloned project** (#7) takes an `https://…` or `ssh://…` address, or `git@host:owner/repo.git`. The project is named after the repository and its folder goes into the first `PROJECT_ROOTS` entry; the dialog shows the path, and **Advanced** lets you change it, the branch, and the runner. **Sign in with** decides who reads the repository: the Git sign-in of the runner host (an SSH key, or `gh auth login`), or one of your GitHub, GitLab and Bitbucket connections. The connection stays the project's code host connection. Do not put a password or token in the address: it is refused, and a user name in an `https` address is dropped. Only clone repositories you trust, because agents read the instructions and settings in them. The row in **Settings → Projects** says **Cloning…** until the runner is done; if it says **Failed**, the reason is below the address: fix it and select **Retry**, or **Remove** the project and add it again. Crewfloor stops a clone after 30 minutes and does not fetch submodules. **Remove** does not delete a folder. To check it works: clone a small public repository, wait for its **Settings** button and launch a run in it; the run gets its own worktree.

For an existing folder, the runner checks the path against `PROJECT_ROOTS` before execution. Adding it registers its location; it does not create or change anything there.

In an existing Git project with at least one commit, each new run starts in a separate **worktree**, a working copy attached to the same repository. The default starting point is committed `HEAD`; uncommitted changes in your original checkout are not included. For a non-Git folder, or a repository without a commit, work happens directly in that folder, with one writing run at a time. **Separate worktree per run** in the project's settings switches a Git project between the two.

**Fetch before each run** (#7) in the project's settings makes each new worktree start from the latest code on the Git server instead of what the project folder last had. It is on for projects Crewfloor cloned, where nobody pulls by hand, and off for folders you added yourself. Before the worktree is made, the runner fetches `origin` over https or ssh with the project's code host connection, or the host's Git sign-in, and starts from the remote branch that the folder's current branch follows. The folder's own files and branch never change. When the folder has commits that are not on that remote branch, the run starts from the folder's last commit; when the fetch fails, it starts from the last code it knows. The run's conversation says so in both cases. Continued runs, a run with its own base ref and projects without a worktree per run do not fetch. To check it works: push a commit to the remote from somewhere else, launch a run, and ask for the last commit.

A new worktree has no installed dependencies or build output. To prepare it, open the project in **Settings → Projects** and enter a **Setup command**, for example `pnpm install --frozen-lockfile && pnpm build`. The host runner runs it with your shell in each new worktree before the agent starts (when a run continues in its worktree, only if the command did not finish there before, so **Try again** repeats a failed setup), without Crewfloor's own secrets in its environment, for up to 15 minutes. Its output tail shows in the run's conversation; a failure fails the run with that output. Empty the field to turn it off.

**When a program is missing.** If the setup command stops because the runner's machine lacks a program, such as `pnpm`, `java` or `mvn`, the run waits and **Approvals** asks whether to install it. Approve, and Crewfloor installs it and runs the setup command again. An agent that finds a program missing while it works can ask the same way. You do not need to open a terminal on that machine.

- The card names the program, its version and where it comes from. The version is the one in your project's `packageManager` field, `.tool-versions`, `.nvmrc` or `.<tool>-version` file, otherwise the newest.
- Programs go in `~/.crewfloor/tools` of the runner's user, without administrator rights, and every run on that machine can use them. A program that the machine has itself goes first. Each program has one version there: the last one installed. Delete the folder to remove them all.
- `pnpm`, `yarn` and `sf` come from npm. Everything else comes through [mise](https://mise.jdx.dev), which Crewfloor downloads from npm with the first such program.
- OpenCode, and Codex for an agent with an OpenAI API key, are offered the same way when a run needs them. Claude Code, and Codex with your own sign-in, are not: they need a sign-in on that machine, so install them there.
- Programs that need an administrator, such as Docker or a C compiler, cannot be installed this way. The run then fails and says what to install.

To retire a project, open it in **Settings → Projects** and select **Archive project**: its runs, chats and workflows stay as history, its workflows and schedules are switched off, it leaves every project picker and new runs in it are refused. It is refused while a run or a workflow is still active there. **Show archived** lists archived projects with **Restore** (workflows and schedules stay off). **Delete** works only for a project that was never used.

### 2. Describe the outcome

1. Open **Tasks → New task**.
2. Enter a **Task title**, such as “Explain how this project starts.”
3. Fill in **Context and acceptance criteria** with the desired result.
4. Select **Save**. The task appears in **New**.

**Tasks** shows the same tasks in three ways (#226): **Board** by status, **List** as a table you sort by its column titles, and **Goals** with each goal's tasks under it. Your choice is kept, and search and the goal filter work in all three. Click a task's number anywhere (a run, an approval, a workflow) to open it beside the page you are on; the address then names the task, so you can copy it. A task that depends on open tasks says **Waits for** with their numbers. **More actions** (…) holds **Import tasks**, **Run backlog** and **Archived tasks**.

Open a task to **Edit** its title, context and labels (any task, local or imported: once a task is on the board it is yours to change; see below), **Archive** it (it leaves the board, workflow triggers and batches; its runs and comments stay), or **Delete** a local task that never ran. The archive button on the **Done** column archives every done task that nothing is still working on. **Archived tasks** under **More actions** lists archived tasks with **Restore**. Archiving is refused while a run or workflow is still working on the task, and a tracker sync never brings an archived task back.

<a id="task-priority"></a>**Priority** (#227) is Urgent, High, Medium, Low or No priority, which every task starts with. Change it with the bars on a card or in a goal, in the **Priority** column of the list, or in the open task. Higher priorities come first in a board column and in a goal, and **Run goal** and **Run backlog** start them first; a task still waits for the tasks it depends on. A change also counts for a batch that is already running. Linear's priority is imported and follows Linear until you change it here; your change stays here and is not sent to Linear. After the update, one sync also brings the priority of the open Linear issues you already have; issues you picked one by one get theirs the next time they change in Linear. To check it works: give a new task **Urgent**, open **Run backlog** and see it first in **Preview**.

An imported task (Linear, Jira, GitHub, Asana, Notion) is edited like a local one (#93). A sync keeps what you changed on the board and still updates the fields you did not touch. The drawer marks the changed fields as **Edited here**; **Use tracker version** takes the tracker's latest value again, and that field then follows the tracker as before. Your edits go back to the tracker too (#94), within one sync: status as before, and the title, description and label changes (labels you added or removed; others on the item stay). Linear, GitHub Issues and Asana (tags) create a label that does not exist yet; Jira creates it on first use. A source's own filter labels are never removed, so an item does not drop out of its source. Notion takes only the title: a description or label edit stays on the board and shows under **Not sent to the tracker**. An agent's `update_task` and `comment_task` calls go the same way. Asana tags are now imported as labels.

Example context:

> Identify the commands needed to start this project, the required configuration, and where its main entry points are. Give me a short explanation with file references. Do not change files.

### 3. Launch a linked agent

On the task card, select **Start linked run**.

If you have agents, **Agent** starts on the agent that last worked on this task (else the last agent used, else your first agent other than the CEO). An agent brings its runtime, instructions, skills and permissions, so **Provider** is hidden; **Model** is an optional override of the agent's model. **No agent (custom)** runs with provider defaults, asks for every permission and keeps your own MCP servers; choose it only on purpose.

With **No agent (custom)**, select the **Provider**: Codex or Claude. **Model** is the same picker as in the agent editor: **Provider default**, **My models**, or type to search the provider's other models.

1. **What should the agent do?** starts with the task's title, tracker link and description. Add instructions or trim it as needed.
2. Leave **Git base ref** as `HEAD`, or enter the committed branch, tag, or commit you want to start from.
3. Select any library **Skills** you want the run to use.
4. Select **Launch agent**.

The app reports **Agent queued**. Open the run from its task card or from **Runs** to follow progress. By default up to two runs execute at once and each agent runs one at a time, so additional work may wait in the queue (see **Parallel runs** below).

For a standalone request, use **Launch agent** on **Runs**, the command bar on **Office** (type `@Name your task` to create a task for that agent; see [Talk to the CEO](#talk-to-the-ceo)), or **Launch an agent** in the command palette. That run will not be linked to a task card.

### Ask for a plan first

When you start a task with an agent, tick **Plan first** in the launch window. The agent then reads the project and hands you a plan as a file. While it plans, it cannot change files, push or merge, and it asks before a command that its own rules do not already allow.

The plan waits under the bell and on the run:

- **Approve and start** continues the same session with the agent's normal permissions. The work begins.
- **Request changes** sends your note back. The agent writes a new version and asks again.
- **Dismiss** starts nothing and puts the task back to **New**.

Until you answer, the task stays **In progress** and no workflow picks it up. If the agent ends without a plan, the task becomes **Blocked**. Plan first works with Claude, Codex and ACP agents, on tasks you start yourself. It is not available for OpenRouter agents or schedules.

### Link tasks to a goal

1. On **Tasks → Goals**, select **New goal**. Enter a **Goal title**, optionally **Why it matters** and a **Target date**, and select **Save**. Its tasks run in the project chosen in the top bar; with **All projects**, choose the **Project** here. A goal belongs to one project; a goal made before this has none until you first run it.
2. Select **Add task** in the goal, or open a task and choose the goal in its drawer. The goal lists its tasks and counts done tasks over linked tasks, such as 1/3, and updates as tasks move to **Done**.
3. A run on a linked task starts with one line naming the goal and why it matters, so the agent sees the reason for its work. The agent panel shows the goal under **Works on**.

#### Run a goal

**Run goal** on an active goal runs its open tasks through a workflow, without labels (#154). Pick one of the project's enabled workflows and how many tasks may run at once, check the **Preview** (tasks start after the ones they depend on), then **Start**. It is a backlog batch named after the goal, so the goal shows it with **Pause**, **Resume** and **Cancel batch**, and it pauses on escalations and budgets as described under [Run a backlog through a workflow](#run-a-backlog-through-a-workflow).

- A task you link to the goal while it runs joins within about a minute. The batch ends when nothing is left.
- When it ends and every task of the goal is done, the goal becomes **done** by itself. If a task escalated, was held back by a hold label or already ran the workflow without finishing, the goal stays **active**; finish that task, then set the goal's status yourself.
- Tasks have no project of their own: **Run goal** always runs them in the goal's project, but a run you launch by hand on a linked task still uses the project you pick there.
- To check it works: link two local tasks to a goal, select **Run goal**, and watch the goal go from 0/2 to 2/2 and its status to **done**.

Through the API: `POST /api/v1/batches` with `{"projectId", "workflowId", "filter": {"goalId": "…"}, "start": true}`.

##### Without a workflow

In a project with no enabled workflow, **Run goal** (and **Run backlog**) asks for an **Agent** instead (#222). That agent takes the tasks one by one.

- There is no review or merge step: each finished task waits in **Ready for review** for you. Look at its run, then move it to **Done**.
- A task that depends on one in review waits too. The goal then says **Waiting for your review** and goes on within about a minute after you move the task to **Done**.
- The batch can end while tasks are still in review. The goal then stays **active**; set it to **done** yourself after your review.
- Behind it is a one-step workflow named after the agent and the project, such as "Ada alone (Website)". It is listed on **Workflows** and used again next time, also if you turned it off or archived it. If you edit it, it becomes an ordinary workflow of the project, and Run goal offers it as one.
- To check it works: in a project without a workflow, run a goal with one task and see the task end in **Ready for review**.

Through the API: send `agentId` instead of `workflowId`.

Change a goal's status (active, done, dropped) on its card. Deleting a goal keeps its tasks; they only lose the link.

## Follow a run and handle approvals

**Runs** lists the runs by what they need: **Needs you**, **Working**, **Queued** and **Finished**. Opening one shows it at `/runs/<id>` in three panes (#223): the list on the left, the conversation in the middle, and the side panel on the right with the run's **Changes** and **Details** beside **Approvals**, **Activity**, **Agent** and **CEO**. Drag the edge of the list or of the side panel to change its width; double-click the edge to reset it.

- Drag the left edge of the side panel to change its width, or hide it with the panel button in the top bar. This browser remembers both.
- In a smaller window the list folds away; the list button next to the run's title shows it. On a phone you see one pane at a time and switch with **Conversation** and **Changes**.
- Select an edit in the conversation to see that file in **Changes**.

| Area                           | What you will find                                                                                                                                                                                                                                                                                                                        |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Conversation**               | The task, what the agent wrote, its tool calls and your decisions, in order. **Copy** under the final answer, and in a step report, copies it as Markdown to paste elsewhere. Earlier and later messages of the same session show here too; **Show steps** opens what the agent did for them.                                             |
| Tool lines                     | Consecutive tool calls fold into one line, such as "Read 4 files and ran 2 commands (1 failed)". Select it for one line per call, and a call for its input and output. A failed command is open from the start.                                                                                                                           |
| Screenshots                    | Pictures that a tool returned (#284), such as a browser's screenshots, show below its line without opening it. Select one to see it large; the arrow keys show the previous and next one, and **Download** saves it.                                                                                                                      |
| Approvals                      | A pending request shows in the conversation, where you can approve or reject it. It is the same request as in the **Approvals** panel; answer it in either place.                                                                                                                                                                         |
| **Result**                     | At the end of a finished run: screenshots, files changed, reported tests, the pull request the agent named, time and cost, and the next step. The task's drawer shows the latest answer under **Runs**.                                                                                                                                   |
| **Changes** tab                | The files the run changed, compared with the commit it started from (committed and uncommitted work), without the skills that Crewfloor puts there for the agent, with line numbers. While the agent works it updates after file changes, at most every 10 seconds, and says when (#225). A very large diff is cut, and the page says so. |
| **Details** tab: usage         | Tokens per model (input, output, cache read, cache write 5m and 1h) and the recorded cost; the provider's estimate shows beside it when it differs. "No usage reported" and a dash mean unreported, not zero.                                                                                                                             |
| **Details** tab: technical log | Status changes, tool events, session details and errors as the runtime sent them. Closed until you open it.                                                                                                                                                                                                                               |
| **Details** tab: worktree path | The folder containing this run's work. Open it in your editor for a full review.                                                                                                                                                                                                                                                          |

A long run opens at its end. Scroll up, or select **Load the earlier part**, to read back to its first words. The events and screenshots of a finished run are deleted after the retention time; its final answer stays, and the **Result** says that the screenshots were removed.

A run keeps at most 100 pictures and 50 MB, and a picture at most 5 MB. One that is over a limit, could not be saved or is not a PNG, JPEG, GIF or WebP is named in its place with the reason. They are stored as the tool returned them, so a page that shows a secret shows it in the screenshot too. The normal backup includes them.

To check it works: open a finished run, select a tool line and then one of its calls, and look for the command's output. For screenshots, [give an agent a browser](#give-an-agent-a-browser) and ask it to open a page and take one.

### Understand run status

| Status             | Meaning and next step                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------- |
| **queued**         | Waiting for dispatch. The run's page says why: no host runner, both slots busy, or a budget.         |
| **Starting**       | The app is dispatching the run to the host.                                                          |
| **running**        | The provider is executing the request.                                                               |
| **Needs approval** | Review the pending permission request.                                                               |
| **completed**      | Execution finished successfully. Review the result yourself.                                         |
| **failed**         | Read the error and the conversation before deciding how to recover.                                  |
| **cancelled**      | The run was cancelled; inspect any work already produced.                                            |
| **interrupted**    | Execution ended without a confirmed successful result. Inspect the workspace before another attempt. |

### Usage limits (#100)

A Claude subscription (local sign-in) has a 5-hour and a weekly usage limit. When a run reaches it, the run fails with **Stopped at the provider's usage limit** and the time it resets; nothing escalates. Runs that would start on the same sign-in or connection wait as **queued** with that reason, and a workflow step that stopped this way runs again by itself after the reset. The new attempt gets the step's original input plus a note that an earlier attempt may have left work in the worktree or on the branch, so the agent continues instead of starting over. When Claude reports no reset time, Crewfloor waits an hour and tries again.

**Settings → Runtimes → Plan usage** shows what Claude last reported per sign-in or connection: allowed, close to the limit (with the share used, when Claude sends it) or limited, the window (for example 5-hour) and when it resets. Crewfloor only shows these numbers; it does not stop runs before the limit.

### Respond to a permission request

1. Open the request from the approvals bell in the top bar (side panel → **Approvals**), **Open approvals** in the ⌘K palette, or **Review approvals** inside its run, or answer it in the run's conversation.
2. Read the card: the agent, the permission categories it needs (for example **Run commands**), and a preview of the command or the file change. **Request details** shows the full request.
3. Choose **Approve** to authorize that request or **Reject** to deny it. Your decision appears in **Activity**.
4. Return to the run to see how the provider proceeds.

The run's **Approvals** list (under its header) keeps every decided request: who allowed or refused it and when, for example "Allowed by alice · 15:03 · Bash: npm test". A decision made with a personal API token records that token's user. Requests refused because the run was cancelled or ended read **Refused automatically**; decisions from before this was recorded read **Decided before Crewfloor recorded who**.

To stop being asked, choose **Always allow <category> for <agent>** and confirm. This approves the request and sets those categories from Ask to Allow in the agent's editor. It applies to runs started afterwards; runs already queued or running keep their rules and may ask again. Push and merge are never remembered this way, and the button does not appear for launches without an agent. Change it back in the agent's editor.

For a shell command on a Claude agent, **Always allow `<command> …`** approves the request and adds `<command>:*` (for example `pnpm:*`) to the agent's **Always allow commands**, so only commands starting with that word stop asking. It is not offered for chained commands, push or merge, or commands such as `rm`, `sudo`, `curl` and `sf`.

Keyboard: click or Tab to a card, then press **A** to approve, **R** to reject, **Shift+A** for always allow, and **↑**/**↓** to move between cards. On a budget card, **A** allows the run and **R** keeps it waiting. On a workflow card, **A** starts or tries the step again and **R** skips it or stops the workflow.

When a Claude agent asks you a question (its AskUserQuestion tool), the card shows the question and its choices instead of Approve and Reject. Pick an option, or type your own answer, then press **Send answers**: the agent receives the text of your answer. **Dismiss** tells the agent you won't answer, and it carries on without one.

Some commands are refused whatever the agent's permissions say: pushing to `main` or `master`, force-pushing, skipping Git hooks with `--no-verify`, and checking out, recreating or moving the default branch. A run works on its own `crewfloor/<run id>` branch; restoring a file from the default branch (`git checkout main -- path`) is still allowed.

An approval decision cannot be changed after submission. Scheduled runs use the same approval process, so they may pause until you respond. Worktree isolation does not replace provider permission controls.

To stop an active run, select **Cancel run** and wait for its status to update. Cancellation does not undo changes already made.

## Review results and continue working

1. Read the final response and inspect the **Changes** tab.
2. Open the displayed worktree folder in your editor. Review the actual files and perform the checks appropriate for your project, especially if the displayed diff is incomplete.
3. If you need changes, leave notes on the lines (see **Leave notes on the changes** below), or enter a follow-up under **Continue this session** and select **Continue in this worktree**.
4. Once the result meets the task's acceptance criteria, use the task card's status dropdown to mark it **done**.

#### Leave notes on the changes

In the **Changes** tab, each changed file has its own section (#177). Files start closed: select a name to open or close it. An open file is coloured by its language, also Apex and Visualforce; an unknown type or a very large file stays plain. A closed file with unsent notes says how many it holds. You can read them while the agent works and leave notes once the run has ended.

- **Add a note:** select a line number, write what should change and select **Save note**. Shift-click another line number to cover several lines. The button at the right of a file's name adds a note on the whole file.
- **Send to agent** sends all notes, and an optional message, as one continuation of the session in the same worktree. The agent gets each note with the file, the line numbers and the code. A review holds up to 50 notes.
- Until you send them, notes are kept in this browser only, also after a reload.
- When the session cannot continue now, for example because another run works on the task or its workflow is at another step, the notes become a comment on the task and the page says why. A run without a task keeps them on the page.
- Once the agent has worked on the files again, an older run shows its changes without notes and links to the newest run. Viewers can read the changes but not send notes.

To try it, let an agent change a file, open its run and leave a note on one line.

The continuation form is available for a finished run with a recorded provider session; continuation also requires its workspace to remain available.

| Action                        | When to use it                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Continue in this worktree** | Keep working with the recorded session and its existing files.                                                                                                                                                                                                                                                                                                          |
| **Retry in a new worktree**   | Start a fresh attempt with the original launch request. Git projects receive a new worktree; non-Git projects still use the original folder. A chat run shows **Send again in the chat** instead: the prompt is sent again as a message in its conversation. A workflow step run has no retry here; retry it from its inbox item or with **Run again** on the workflow. |
| **Start linked run**          | Make a new request associated with the same task, choosing its configuration again.                                                                                                                                                                                                                                                                                     |

#### Write while the agent works

You don't have to wait for a run to end (#224). Write under **Message the agent** and select **Send when this run ends**. The agent is not interrupted: the message waits above the box and goes out as the follow-up a few seconds after the run completes, also when you closed the browser. The page then moves on to the new run.

- **Edit** takes the text back into the box, **Remove** drops it. A second message joins the one that waits.
- When the run is stopped, fails or is interrupted, nothing is sent. The message stays, and you can select **Send now**, **Edit** or **Remove**. It also stays, with the reason, when the session is busy with another run.
- In a workflow, the agent answers your message before the workflow goes to the next step.
- A merge step, an agent in a parallel step and an OpenRouter agent outside a chat take no messages; the page says so.

**Runs** and a task's run list start with the newest runs; **Load older runs** at the bottom loads earlier ones page by page, also for one project, one conversation or the **Archived** list.

To tidy the list, open a finished run and select **Archive run**, or choose **Select** above the list, mark several finished runs and select **Archive runs** (#223). **Archive every finished run…** takes all of them, also those not loaded yet. Archived runs move to **Archived**, where you can restore them. They still count in usage and budgets.

Successful linked execution moves an unfinished task to **Ready for review**. Failed or interrupted execution moves it to **blocked**. You control the final **done** decision. Changing a task's status is a tracking action; it does not cancel a run.

The app does not automatically merge or push completed work and has no merge button. Use your editor or normal Git workflow to commit and integrate reviewed changes. Marking a task done does not apply those changes to your original checkout.

## Reuse instructions with agents and skills

### Reuse an agent

1. Open **Agents → New agent**, or select an agent card to edit it.
2. Set the runtime, optional model, **Instructions** and skills, then save.
3. Choose the agent under **Agent** in a future launch or schedule form.

See [Choose a runtime, connection and model](#choose-a-runtime-connection-and-model) for the **Runtime and model** section.

Use instructions for repeated preferences, such as “Explain findings with file references and prioritize correctness.” Put the particular job in **What should the agent do?** Agent presets are gone: each former preset is an agent with the same name, and schedules saved with a preset keep running through that agent.

### Choose a runtime, connection and model

The agent editor's **Runtime and model** section decides who runs the agent and on which model.

1. **Runtime**: **Claude** (Claude Code or the Claude Agent SDK), **Codex** (the Codex CLI) or **OpenRouter** (any OpenRouter model, no files or shell).
2. **Connection**: which credentials pay for the run. **None** means the CLI's own sign-in on the runner machine (your Claude or ChatGPT subscription). An API-key connection (Anthropic or OpenRouter, added under **Settings → Connections**) uses that key; the key itself stays in the runner host's `.env`.
3. **Model**: open the picker. It lists the models that runtime and connection can use right now, with the API id under each name (for example **Sonnet** `claude-sonnet-5-5`). It opens on **My models**, the models your workspace works with. Type to search all of them: "sonn" lists the Sonnet models, "deep" the DeepSeek models on OpenRouter. A model you pick from **All models** joins **My models** with its price. **Runtime default** leaves the choice to the CLI. When nothing matches, you can still use what you typed with **Use `<id>`**, for example for a model released after the list was loaded.

With your own Claude sign-in, a new Claude model shows after you update Claude Code on the runner machine (`claude update`) and refresh the list.

Where the list comes from:

| Runtime and connection                   | List                                                                                           |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Claude, **None** or Claude Code sign-in  | Claude Code's own `/model` list for your sign-in, asked on the runner machine (no tokens used) |
| Claude, Anthropic API key                | Anthropic's model list for that key                                                            |
| Claude, OpenRouter key                   | OpenRouter's Anthropic models                                                                  |
| Codex                                    | The Codex CLI's model list for your sign-in; the default is marked **Default**                 |
| OpenRouter, with or without a connection | OpenRouter's public model list, with context size and price per million tokens                 |
| OpenCode, OpenRouter or Anthropic key    | That provider's list, with `openrouter/` or `anthropic/` in front of each model                |
| OpenCode, **None**                       | OpenCode's own list for its sign-in and config on the runner machine                           |

The footer of the picker says which list you see:

- **Provider list, updated …**: the live list. It is loaded the first time you open the picker and again when it is a day old; the refresh button loads it now.
- **Loading models from the provider…**: the runner is fetching it; the picker updates by itself within a few seconds.
- **Showing the built-in list**: no live list has arrived yet, so Crewfloor shows the list it ships with. The usual reason is that the runner is offline (start it, then reopen the picker or press refresh). **Last refresh failed: …** tells you why the last try failed, for example a rejected key or a CLI that is not signed in.

A saved model that is missing from the live list stays selected and shows **Not in the provider's current list**. The agent still saves; change it if the provider retired the model. Aliases such as `opus` or `sonnet` (Claude) and `openrouter/auto` stay at the top of the list, because they follow the newest model.

### Allow or block specific commands

Under **Permissions → Run commands** in the editor of a Claude, Codex or ACP agent, write one rule per line, as in Claude Code's `settings.json`:

- **Always allow commands**: matching commands run without an approval card, for example `pnpm test:*` or `git diff:*`.
- **Never allow commands**: matching commands are refused even when Run commands is Allow, for example `sf:*`.

`pnpm test:*` matches any command whose first words are `pnpm test`; a rule without `:*` matches the whole command only. In a chained command (`a && b`, `a | b`), one part matching a never rule refuses the whole command, and Always allow needs every part to match a rule. Never allow wins over Always allow; anything else follows the Run commands setting. Push and merge keep their own settings, and pushing to the default branch is always refused. With Run commands set to **Block**, the rules are ignored. Changes apply to runs started afterwards. OpenRouter agents have no shell and take no rules. On an approval card for a command, **Always allow `<command>` …** adds the command's first word as a rule. **Settings → Policies → Default command rules** sets the rules new agents start with; existing agents keep theirs.

Crewfloor's rules come first on every runtime. A repository's own settings (`.claude/settings.json`, Codex's `.codex/` config, `opencode.json`) still load and can let the agent run a command Crewfloor would only ask about; they can never run a command Crewfloor refuses. Codex agents whose Run commands is not Allow, or that have rules, run with Codex's `untrusted` approval mode, so every command Codex does not know as safe is checked by Crewfloor first; expect more decisions than before, answered at once unless the outcome is Ask.

### Hire from a template

1. Open **Agents → Hire from a template**.
2. Pick a template (Developer, QA, Senior reviewer, Content writer, Editor, Support, Support lead, Sales), a department pack (Engineering, Content or Support team) or one of your saved templates.
3. Check the proposed names. A name already in use gets a number, such as "Developer 2".
4. If the dialog says a template has no connection yet, add one in **Settings**; until then the agent uses its runtime's default.
5. Select **Hire agent** (**Hire 2 agents** for a pack of two). A pack creates its department when it does not exist yet, and either every agent is hired or none is.

To reuse an agent you tuned, select its card and choose **Save as template** in the agent panel. The template keeps every setting except the name.

### Notes an agent keeps

An agent starts every task fresh. With notes it no longer has to find out the same thing twice, for example "Run `pnpm db:up` before the tests" (#191). Notes belong to one agent in one project, and the agent gets them at the start of every new task there.

- While it works, an agent can suggest up to three notes, or a better text for one it has. The run and its task go on without waiting for you.
- The suggestions of a run wait on one card under the bell. **Keep** puts a note to use, **Edit** lets you change the text first, and **Discard** deletes the suggestion. Until you keep it, a note is in no run.
- Select an agent to see its **Notes** per project, with who wrote each one, from which run and when. You can also add, change and delete notes there.
- A run page shows **Started with 2 notes** and what they said at the time. A continued session keeps the notes it started with; changes count from the next new task.

Read a suggestion before you keep it, because it works like an instruction, and agents also read text from outside, such as issue comments and web pages. An agent can have 20 notes per project with 300 characters each. Rules for every agent belong in the project's `CLAUDE.md` or `AGENTS.md`. Only owners and admins can change notes; everybody can read them. To stop the suggestions, edit the agent and clear **Suggest notes** under **Instructions**. It still gets the notes it has.

### Share or move a team

A team file holds agents, the skills they use and workflows. Use it to share a team or to move it to another Crewfloor. You need the admin role.

**Export:**

1. Open **Agents → Export team**, enter a name and tick agents and workflows.
2. Select **Preview**. It lists what goes in. An agent that a workflow names comes along by itself.
3. If a text looks like it holds a key, or names a folder on your computer, the preview says where. Check these places. The check finds common key formats, not every secret, so read the instructions yourself too.
4. Select **Download file**.

Keys, connections, sign-ins, MCP server settings, budgets, project folders, tasks and runs are never in the file.

**Import:**

1. Open **Agents → Import team** and choose the file. Nothing is saved yet.
2. Read the instructions, permissions, skills and workflows. Someone else may have written them.
3. An agent gets at most your default permissions. If the file asks for more, you see what, and you can tick **Use the permissions and commands from the file** for that agent. Your own never-allowed commands always stay.
4. Tick the MCP servers and plugins an agent may use. A skill that can run commands without asking is left out until you tick it.
5. Select **Import team**. The team's workflows go into the project chosen in the top bar; with **All projects**, choose one here first.

A taken name gets a number. If you already have a skill with the same name, the agent uses yours unless you import the other one under a new name. Workflows arrive turned off and nothing runs. To check it works: export a team and import it again; you get a second team with numbered names.

### Import an existing skill

1. Open **Skills & Plugins → On this Mac** and select **Discover local skills**.
2. Wait for the runner to fill the list. Select a row to read the whole description and see where the file is.
3. Select **Import copy** beside a skill.
4. Open its card under **Library** to inspect or edit it.

Imported skills are independent copies. Editing a library copy does not change the source skill. Select the skill's checkbox when launching a run or editing an agent; simply adding it to the library does not apply it to every run, unless you make it available to all agents (below).

The search box looks through **Library**, **On this Mac** and **Plugins** at once, by name and description. The number on each tab is how many match.

### Make a skill available to all agents

Open the skill's card and turn on **Available to all agents**. The card then says **All agents**, and every Claude and Codex run installs the skill, including launches without an agent. Only the skill's description costs tokens until an agent uses it. OpenRouter agents never get global skills, because their runs include every skill's full text. A run can load at most 30 skills, global ones included.

To turn a global skill off for one agent, open the agent editor and deselect it under **Skills and MCP** (global skills are labelled **· all agents**). Other agents keep it.

### Install, update and remove plugins

Plugins are Claude Code plugins: bundles of skills, subagents, hooks and MCP servers. Claude agents can use them; other agents cannot. They are installed on the default runner's machine, which needs Claude Code. Only an admin can install, update or remove them.

1. Open **Skills & Plugins → Plugins** and select **Install plugin**.
2. Search by name or by what the plugin does, and select **Choose**. The search covers every plugin list that Claude Code on the runner machine knows.
3. Read what it brings and runs. Nothing is installed yet. A yellow note means the plugin runs programs on the runner machine, with the same rights as the runner, so install it only if you trust its author.
4. Choose the departments and agents that can use it, then select **Install**. A plugin without hooks and MCP servers can also be for **All agents**. New runs of the chosen agents have it; no other agent gets it.

If the plugin changes between your look and the install, Crewfloor stops and asks you to look again. Some plugins are made by a command; you then see that command, and only that command runs when you install.

**Another list.** If your plugin is not found, enter its Git repository under the results (`owner/repository` or an https address) and select **Add list**. A private repository works when Git on the runner machine can already read it.

**Updates.** Once a day, and when you select **Scan plugins**, the runner checks for newer versions. Nothing updates by itself: the row shows **Update to …**, which opens the same page for the new version first. Who can use the plugin stays the same. A plugin that is made by a command gets no update notice.

**Remove.** Names who uses the plugin first. Runs that are working keep it until they end. If you install it again, choose again who can use it.

To check it works: install a plugin for one agent, start a run with that agent and ask which skills or tools it has.

### Create or revise a skill

Select **Skills & Plugins → Create skill** and enter Markdown beginning with a name and description:

```markdown
---
name: focused-review
description: Review a change for correctness and explain actionable findings.
---

Read the relevant project instructions.
Review the requested change for correctness and missing edge cases.
Report actionable findings with file references.
```

The name must start with a lowercase letter or digit and contain only lowercase letters, digits, and hyphens, up to 64 characters. Select **Save skill**.

To revise a skill, open its card, edit the text, and save. **Version history** lists every revision with its date. **Compare with previous** shows the lines added (`+`) and removed (`-`) since the revision before it; **Restore** loads a revision into the editor, and **Save skill** saves that content as a new revision. Existing queued or running work keeps the skill snapshot already captured for it, and **Continue** on a finished run reuses that run's snapshot.

The dialog also lists the agents that use the skill, each marked **latest** or **pinned vN**. The card shows how many agents use it.

If someone saved the skill while you had it open, saving shows "Skill changed since it was opened" with the latest revision number. Your draft stays in the editor. **Compare with vN** shows how your draft differs from the latest revision; **Save as vN+1** saves your draft on top of it. The other edit stays in the history either way.

### Lean defaults for every run

- **Denied tools are removed.** An agent with **Run commands** set to **Block** runs without `Bash`; **External action** blocked removes `WebFetch` and `WebSearch`; **Write files** blocked removes `Edit`, `Write` and `NotebookEdit`. Templates can remove more tools. This applies to Claude agents.
- **MCP tool search.** Claude agents with MCP servers load tool descriptions on demand. Change it in **Settings → Policies → MCP tool search**: **On** (default) always does, **Auto** does so only when they would fill more than 10% of the model's context window, **Off** loads every tool up front.
- **Effort.** New agents think at **medium** effort. Built-in templates set it explicitly (the senior reviewer uses **high**), and the Developer, QA and Senior reviewer templates add a read-only `explorer` subagent on Haiku for broad searches.
- **Same configuration, same hash.** Each run records a configuration hash in its session event and its input. Two runs of an unchanged agent share it; changing the instructions, a skill revision, a grant, the model or the effort changes it.
- **Measured context cost.** In the agent editor, under **Skills and MCP**, **Context per run** shows the median number of tokens the agent's setup sent with its first reply (instructions, tools, skills, plugins) and the cache hit share, both over its last 20 runs. It reads "No runs yet" until a Claude run has reported. Numbers come from the provider, never an estimate; Codex and OpenRouter runs do not report a first-reply figure yet.

### Pin a skill on an agent

In the agent editor, under **Skills and MCP**, each chosen skill has a revision select. **Latest (vN)** always uses the newest revision; choosing a version pins the agent to it, so later edits to the skill do not change that agent's runs. A **Retry** is a fresh launch and uses the agent's current pins.

Skills a project ships in its own `.claude/skills` or `.agents/skills` (committed) load in every run on that project without importing them; the agent editor lists them under **Skills** as "From the project …" after the runner's next scan. If a selected library skill has the same name, a new worktree keeps the project's copy and the run's conversation says so. In a non-Git folder or a continued run, where the existing file may be an earlier library copy, a differing skill still fails with a collision message: rename the library copy or resolve the file before retrying.

## Give agents apps

Agents can use Gmail, Google Drive, Google Calendar, Salesforce, Slack and monday.com while they work, for example to answer a question from your mailbox. Open **Apps (MCP)** in the rail and select **Add app**; the window shows the setup steps for the app you pick.

These apps give agents tools. They do not copy tasks to your board: for that, import them from a tracker, such as [Linear](#import-linear-issues) or [Jira](#import-jira-issues).

**Google (Gmail, Drive, Calendar).** You create one client in Google Cloud and use it for every Google app:

1. Select the link that turns on the app's API and its MCP server, and pick a Google Cloud project.
2. Under **Audience**, choose **Internal** with Google Workspace, or **External** with your address under **Test users**. While an External app is in **Testing**, Google ends each sign-in after 7 days, and you connect again.
3. Create a client of type **Web application** with the callback address the window shows. If Google offers **Use this client for an AI-powered agent**, tick it.
4. Paste the client ID and secret, and select **Connect with Google**.

The next Google app needs only step 1. Each app has its own sign-in, so you can give Gmail to one agent and Calendar to another. A sign-in asks for read access only; tick **Allow changes** for more: drafts and labels in Gmail, new files (and edits to those) in Drive, events in Calendar. Google leaves out tools that need its own approval form, such as sending mail or sharing files.

**Salesforce.** Agents query and search records through Salesforce's own hosted MCP servers, as you: they see what your user may see. Setting it up needs an admin of the org, on Enterprise Edition or above, or a Developer Edition.

1. Choose the org: **Production or Developer Edition**, or **Sandbox or scratch org**. Salesforce charges a production org for these calls by usage and does not charge a sandbox, so try a sandbox first.
2. Tick the servers agents may use, and activate the same ones in Setup under **MCP Servers**. **SObject Reads** only reads records, **SObject Mutations** also creates and updates them, **SObject All** also deletes them. **Salesforce** reaches Setup, users, metadata and Apex: its `dispatch` tool can change the org itself, so leave that tool off under **Access** if agents should only look.
3. In Setup, assign yourself the permission set **Manage Headless Toolkit**. Open **Headless Toolkit** from the App Launcher and select **Start Registration**. Choose **On a user's local machine** for Crewfloor on your own computer, otherwise the provider's server. Keep **With Salesforce (OAuth)** and enter the callback address the window shows as the **Redirect URL**. You cannot make an External Client App for this by hand any more; one you made earlier with the `mcp_api` scope also works if it issues JWT-based access tokens. On your own computer the callback address starts with `http://localhost`, also when you open Crewfloor at `127.0.0.1`: Salesforce and Slack do not take the other form.
4. Under **Agent Identity**, open the agent, then **Authentication → Consumer Key & Secret → View in Setup**. Paste the key, and the secret if your org requires one, and select **Connect with Salesforce**. A new agent can take 30 minutes to work.

For any other server, such as one you built in the org, paste its URL from Setup under **Another server**, or enter its name (`custom/my_server`). A URL with your My Domain (`…/v1/d/acme/…`) also makes Crewfloor sign in at your org's own page, which an org that only allows sign-ins through My Domain needs.

Each server is an entry of its own, with its own **Access**, and all servers of an org share one sign-in and one consumer key: **Reconnect** on any of them renews all. To add a server later, select **Add app → Salesforce** and pick the org under **Org**; the key is not needed again. For a second org, choose its kind there instead. Salesforce allows 20 tool calls in 10 seconds.

**Slack.** Agents work as you: they see the channels and messages you see, and a message they send appears under your name with the app's name below it. You create a Slack app of your own; a workspace may ask an admin to approve it.

1. Tick **Allow changes** first if agents should also send messages, add reactions and edit canvases.
2. Select **Create a Slack app**, choose **From a manifest**, pick your workspace, and replace the JSON with the one the window shows. It holds the callback address, the permissions and the switch for Slack's MCP server.
3. In the app's settings, open **Basic Information → App Credentials**. Paste the client ID and secret, and select **Connect with Slack**.

To allow changes later, first add `chat:write`, `reactions:write` and `canvases:write` in the Slack app under **OAuth & Permissions → User Token Scopes**, then tick **Allow changes** and **Reconnect**. To take them away again, remove the app from Slack before you reconnect: Slack keeps permissions it gave before, and Crewfloor refuses a read-only sign-in that can still write.

**monday.com.** Paste your personal API token. Agents can do everything the token can, so limit them to single tools under **Access**.

Then:

1. **Check** (it runs by itself after connecting) lists the app's tools.
2. Under **Access**, choose who may use it. Nobody can until you do.
3. Give the agent a task in plain words: "Find this week's invoices in my mail and list the amounts."

Everything you paste is encrypted in the browser to the runner; Crewfloor stores only ciphertext. The agent never gets the app's token: it talks to the runner, which adds it, and only while the run is active and for the tools you granted.

Select an app's name to rename it, change **Allow changes** (then **Reconnect**), replace the client or token, or **Remove** it. Removing the last app of a Google account also ends the access at Google; before that, end it yourself under [your Google Account's connections](https://myaccount.google.com/connections) if you want to.

- **not connected**: the sign-in was not finished. Open the app and select **Connect**.
- **connect again**: the runner has a new key, so the stored sign-in cannot be read.
- A run whose app sign-in has expired fails at the start and names the app. Select **Reconnect**, then retry.

## Give an agent a browser

With a browser, an agent can open web pages, test them and take screenshots, which show in its run. It works for every runtime.

1. Open the agent and select **Edit**. Under **Browser**, select **Its own browser**.
2. If a yellow line says something is missing, fix it there. Claude agents need the Playwright plugin: select **Install plugin**. Every agent needs Google Chrome on the runner machine: run the command shown there on that machine, and the line goes away within a minute.
3. Save the agent.

Each run gets a clean browser without a window and without your accounts, so it works on a server and several agents can test at the same time. The browser closes when the run ends or is stopped. A launch names anything that is still missing; the run then goes ahead without a browser and says so.

- **Use the browser without asking** covers opening, clicking, typing, reading and screenshots. Running free code in a page and uploading files always follow the agent's permissions. So does saving a file outside Playwright's own folder (`.playwright-mcp`) by an agent that may not write files. The agent can open any site the runner machine reaches, internal ones too. Switch this off to approve each step as an outside tool.
- The agent is asked to save screenshots in `.playwright-mcp`, which Git ignores, so they stay out of its changes.
- **Add proof to the task** tells the agent to hand over the screenshots that show its result. You find them with the task's deliverables. It is on in the **QA** template. OpenRouter agents have no folder for files, so it does nothing for them.

A run that plans first has no browser while it plans. A run that reads text from outside, such as an imported issue, asks before each browser step, whatever the switch says. To use another Chromium browser than Google Chrome, set `PLAYWRIGHT_MCP_EXECUTABLE_PATH` to its program in the runner's `.env` and restart the runner.

To check it works: start a run with "Open http://localhost:3000 and take a screenshot", with the address of an app that runs on the runner machine. The screenshot shows below the tool line.

## Give agents MCP servers

Open **Apps (MCP)** in the rail. For an app from the list, see [Give agents apps](#give-agents-apps); this section is for every other MCP server. Each row shows a health dot (grey: not checked, green: healthy, red: check failed, with the error below the name), the server name, how it connects (`stdio · <command>` or `HTTP · <host>`, plus "token ref" or "headers" when set), who may use it, an on/off switch and **Access**. The MCP strip in the 3D office lists only the servers that are on, with the same health dot.

1. Select **+ MCP server**. Enter a lowercase name such as `github` and choose the transport.
2. For **stdio**, enter the command and one argument per line. Add environment variables as rows: the name the server expects, then the name of the host environment variable that holds the value.
3. For **HTTP**, enter the URL, optional header rows and an optional bearer token variable.
4. Select **Add server**.

Crewfloor stores only variable names. Put the values in the host `.env`, never in the browser, and restart the runner.

Select **Check** to have the host runner start the server (or call its URL), run the MCP handshake and list its tools, with a 15-second limit. Env and header refs are resolved on the runner host only; a ref that is not set fails the check and names the variable. When the runner reports a ref as unset, the row says "Env var missing on this host" without a check.

Select **Discover from this machine** to list servers found in Claude Code (`~/.claude.json` user and local scope, `.mcp.json` in each folder under `PROJECT_ROOTS` and its direct subfolders) and Codex (`~/.codex/config.toml`). **Import** creates an editable copy in the registry; a name that already exists is refused. Secret values are never copied: `${VAR}` becomes the ref `VAR`, and a literal value becomes a ref named after its key (for example `GITHUB_TOKEN`) with a **review refs** tag, so export that variable on the runner host or point the ref elsewhere. SSE servers are skipped.

Select **Access** to check the departments and agents that may use the server. An agent gets a server when it or its department is checked. Leave the tools box empty for all tools, or list tool names separated by commas; after a successful check, the server's tools appear as chips you can toggle. The agent editor's **MCP access** chips offer the same servers.

Select a server's name to edit or delete it. A server cannot be deleted while a department or an active agent has access; the drawer names them. Servers carried over from older agent settings show an amber **needs setup** tag until you add a command or URL. Runs of an agent get only the servers and tools it is granted, on every runtime. A granted server still marked **needs setup** is left out of the run, and the run shows "MCP server X is not configured". A ref that is not set on the runner host fails the run before the provider starts and names the server and the variable.

**Changed:** Claude Agent SDK agents (API-key connections) no longer read MCP servers from the project's `.mcp.json`. They lose those servers until you import them with **Discover from this machine** or add them by hand, and grant them on **Access**. Codex agent runs switch off every server in `~/.codex/config.toml` that the agent is not granted; a server Codex still loads from elsewhere (for example a project or managed config) fails the run with its name, so disable it there. Launches without an agent keep Claude Code's and Codex's own MCP settings.

## OpenRouter agents

For work that needs no files or shell (marketing, sales, support) or a non-Claude model, choose the **OpenRouter** runtime in the agent editor, an OpenRouter connection and a model from the picker, which lists OpenRouter's catalog (see [Choose a runtime, connection and model](#choose-a-runtime-connection-and-model)). Put the key in the host `.env` under the connection's variable name and restart the runner.

- Launch such an agent from its schedule or with `POST /api/v1/runs` and its `agentId`. A run without an agent cannot use OpenRouter.
- The agent sees its instructions and the full text of its skills, the Crewfloor platform tools and only the MCP tools it is granted. Every granted tool call goes through the approval inbox as an **external** action; the platform tools do not (see [Let agents act in Crewfloor](#let-agents-act-in-crewfloor)).
- Replies appear per turn, not per token. The run has no worktree and no diff, and it cannot be continued; start a new run instead.
- Subagents are not used on this runtime; the run records one error and goes on without them.
- A run stops at its budget cap when OpenRouter reports cost, and after 50 model turns. Free models report no cost, so only the turn limit bounds them.
- Nothing is retried. A failed tool call fails the run, because the tool may already have acted.
- Recorded cost is what OpenRouter reports. A request cancelled or timed out mid-call may still be billed without being recorded, so the real spend can be higher.

## ACP agents (OpenCode)

To run a coding agent that speaks the [Agent Client Protocol](https://agentclientprotocol.com) (ACP), choose the **ACP agent** runtime in the agent editor and pick the agent. OpenCode is the first one. When the runner's machine does not have it, the first run asks in **Approvals** whether to install it (version 2, from npm, in `~/.crewfloor/tools`). You can also install it yourself (`opencode` on the `PATH`, or set `OPENCODE_BIN`). The run starts `opencode acp` in the run's own worktree, like a Codex or Claude run, so it has files, a shell and a diff.

- **Connection.** An OpenRouter connection reaches OpenCode as `OPENROUTER_API_KEY`; name the model `openrouter/<model id>`, for example `openrouter/deepseek/deepseek-v4`. An Anthropic connection becomes `ANTHROPIC_API_KEY` (`anthropic/<model id>`). With **None**, OpenCode uses its own sign-in and config on the runner host. An empty model uses OpenCode's default.
- **Permissions.** Crewfloor gives OpenCode run-only settings that outrank the repository's `opencode.json`: every tool call asks first, and the categories the agent denies are denied inside OpenCode too. Crewfloor answers each request from the agent's permissions: an allowed action goes ahead, an **Ask** waits in the approval inbox, and pushing to the default branch is always refused. Crewfloor never answers "always allow", so nothing outlives the run.
- **Attended only.** For now an unattended workflow step cannot use an ACP agent: the step fails with a message that says so. The ACP protocol lets an agent skip asking, so Crewfloor first has to prove its refusals hold for each agent.
- **Effort** is sent only when the agent offers it. **Stop** cancels the turn, and **Continue** resumes the same session.
- **Not yet:** skills, plugins and subagents, and MCP servers over HTTP unless the agent supports them. The agent's instructions are sent at the start of a new session's first message.
- **Usage** shows the tokens OpenCode reports for each run, and its cost when OpenCode reports one in US dollars.

## Schedule work

1. Open **Calendar → New schedule**.
2. Enter a **Schedule name**.
3. Choose **Recurring cron** or **One-time**.
4. For recurring work, set **Timezone** and **Cron expression**. For one-time work, fill in **One-time date**.
5. Fill in the project, provider, prompt, and other launch fields as for a manual run.
6. Select **Save**, then check **Next execution** in the schedule list.

Recurring examples:

| Cron expression | Runs at…             |
| --------------- | -------------------- |
| `0 9 * * 1-5`   | 09:00 every weekday. |
| `0 10 * * 1`    | 10:00 every Monday.  |
| `0 18 * * *`    | 18:00 every day.     |

Recurring expressions use the **Timezone** field, which defaults to your browser's time zone (UTC when a request omits it). The **One-time date** input uses your browser's local timezone instead. Displayed execution dates use your browser's locale and timezone.

Your Mac, application services, and host runner need to be available to execute work. After downtime only the latest missed recurring occurrence runs; the others are skipped and shown in Activity. One-time jobs wait until the runner returns. A schedule does not overlap its own queued or active run.

For recurring work owned by an agent, choose **Type → Routine for an agent**, pick the agent and give a **Task title**; the prompt becomes the task's brief. Each occurrence files that task and queues a run for the agent. With **Ask me before each run**, the occurrence waits in Approvals as "Run <name> now?" (**Run now** or **Skip**); an unanswered one expires when the next occurrence comes due or when you pause or delete the routine. A skipped or expired occurrence removes its task. A one-time routine's question waits until you answer it.

### Start a schedule from a webhook

Another program can start a schedule by sending a message to its address: a failed deploy, a new error in Sentry, a script on your computer. Choose **Type → When a message arrives**, or tick **A message can start it too (webhook)** on a recurring schedule or a routine. An existing one gets an address with **Webhook** on its row. It needs an agent, and `CREWFLOOR_SECRET_KEY` (`pnpm setup` writes it).

After **Save** the dialog shows the **Address** and the **Secret**. The secret is shown this once. Try it with the default, **Secret in a header**:

```sh
curl -X POST 'http://127.0.0.1:4311/api/v1/hooks/schedules/<id>' \
  -H "Authorization: Bearer $WEBHOOK_SECRET" \
  -H 'Content-Type: application/json' \
  -d '{"title":"Something happened"}'
```

**Check it works:** the answer is `{"ok":true}`, and within about 5 seconds **Last messages** shows **Started** with a link to the run.

- **How the sender proves itself:** a secret in the `Authorization` header (scripts, CI, Grafana); a **Signature**, HMAC-SHA256 of the message as hex in a header you name (GitHub, Sentry, Grafana); or **Standard Webhooks** (`webhook-id`, `webhook-timestamp`, `webhook-signature`, at most 5 minutes old).
- **Fields of the message for the prompt:** a name and a path such as `data.issue.title` or `alerts.0.labels.alertname`. **Pick from an example message** reads a pasted example in your browser. The fields come after your prompt, marked as text from outside, each cut at 2,000 characters and all together at 8,000. Crewfloor stores nothing else of the message.
- **Start only when:** up to 3 conditions, such as `action` is `opened, reopened`. Without one, every message starts a run, a service's test message too.
- **Most runs in 24 hours:** 20 unless you change it. Later messages start nothing.
- **What the agent may do:** a message can hold instructions meant to mislead the agent. With message fields in the prompt, commands, the network, apps and pushes ask first, merging is refused and "always allow" command rules do not count. In a project that works in its own folder, writing asks too. **Continue** and **Retry** keep this. **Use the agent's own permissions** lifts it for one schedule.
- **One at a time:** while a run works, up to 10 messages wait, for at most a day. A message that comes while the schedule is paused or held never starts later. With **Ask me before each run**, the question expires after a day.
- **Repeats:** the same message sent again starts nothing. With a secret in the header, add an `Idempotency-Key` header of your own to each event; without an id, the same text within 10 minutes counts as a repeat. With a signature, the same text counts as a repeat for 7 days.
- **Refused:** a wrong secret or signature is answered with 401, and the dialog shows when and why.

**GitHub:** in the repository, **Settings → Webhooks → Add webhook**. Content type `application/json`, your address and secret, and the events you want. In Crewfloor choose **Signature** with the header `X-Hub-Signature-256`, and a condition, or GitHub's first ping starts a run.

**Sentry:** create an internal integration with a webhook URL. In Crewfloor choose **Signature**, the header `Sentry-Hook-Signature`, and put Sentry's client secret in **Secret from the other service**.

Messages from the internet reach a hosted Crewfloor directly. A local one needs a tunnel: see [Webhooks on a local install](DEPLOYMENT.md#webhooks-on-a-local-install).

The calendar above the list shows a week (default) or month in your browser's time zone: solid cards for runs and one-time schedules, dashed cards for recurring schedules over the next 30 days, tinted by the agent's department. Select a run card to open the run, or a schedule card to jump to its row.

Select **Pause** to stop future scheduling or **Enable** to resume it. While the queue, the schedule's agent or that agent's department is paused, the row shows **Held** in place of the next execution: a recurring schedule skips those occurrences, and a one-time schedule starts after you resume. When Crewfloor turns a schedule off itself, because its launch can no longer start (for example its agent was archived) or its project was archived, the row shows **Turned off:** and the reason in place of the next execution. Fix the cause, then select **Enable**, which clears the reason. Use the row's delete control to remove the schedule. Pausing or deleting a schedule does not cancel a run already created; open that run and use **Cancel run** if needed. To change the timing or prompt, replace the schedule using the current UI.

## Run tasks through a workflow

A workflow sends a task through ordered steps, such as Developer then QA, with one run per step. Build them on **Workflows**: **New workflow** (or a workflow's name) opens the editor with the name, project, trigger (a task status and, optionally, a task source), loop limit, hand-off limit and the steps. Add, remove and reorder steps with the arrows; for a role step the editor shows which agent it would pick now. A transition that goes back to a later step or has no target is refused under its step before anything is saved. The same definitions work through `POST /api/v1/workflows`. Each step names a fixed agent or a role, a prompt (`{{task.title}}`, `{{task.description}}`, `{{task.url}}` and `{{handoff}}` are filled in) and where to go next.

- A new workflow is disabled. `POST /api/v1/workflows/<id>/enable` turns it on and answers `matching`: the number of tasks its trigger picks up now, including tasks that were already in that status. Check it before enabling a workflow on a busy board.
- With a trigger (`{"status": "review"}`, optionally with a task source), every task in that status that has not run this workflow starts it within a few seconds (after the next sync when the status changed in the tracker), always in the workflow's own project. When a task ends, the workflow does not pick a next one; use [Run backlog](#run-a-backlog-through-a-workflow) for that. Without a trigger, open the task and pick the workflow under **Workflow → Start workflow**, or call `POST /api/v1/workflows/<id>/instances` with `{"taskId": "…"}`.
- A role step goes to an idle agent with that role first, then to the least busy one. Activity shows each hand-off, for example "Workflow → Ada: Develop (idle)". Paused agents are never picked, and the usual parallel run limits and budgets apply.
- A task with a run already in progress waits until that run ends; a role with no available agent waits until one is free or hired. A step that cannot start, for example because its fixed agent was archived, stops the workflow for that task and records the error.
- When a step's run ends, the next step starts about 10 seconds later on the same task, in the same working folder as the first step, with the previous step's hand-off (or else its final answer) in its prompt (`{{handoff}}`). When the last step ends, the task is marked done (and the tracker issue follows).
- **When the step ends → It reports a status** (#106) routes the workflow by what the agent reports. The status is one of three, and only it decides where the task goes:
  - `success`: the step's work is done (**On success**).
  - `failed`: the work was judged and is not good enough, for example a review that asks for changes (**On failed**, often **Back to** the Developer step).
  - `blocked`: the agent cannot go on without something only you can give, such as a credential or a decision. **On blocked** escalates to you by default; the card shows the agent's summary and questions.

  Next to the status the agent reports a summary and, when it has them, **warnings** (done, but worth a look), **assumptions** (choices it made itself instead of asking), **open questions** and **artifacts** (pull request links, branches). "Completed with warnings" is `success` with warnings; "needs info" is `blocked` with questions. The run page shows the report under **Step report**, and the next step gets it with the summary in `{{handoff}}`. A run that crashes, times out or reaches a usage limit is a run state, not a status: it stops or waits as described below.

- How the status arrives, from the most to the least reliable: Claude steps return it as structured output (the runner asks Claude Code for a JSON report at the end of the step); any agent can call the platform `handoff` tool with `status`; and as a fallback the last line of the reply may read `STATUS: success`, `STATUS: failed` or `STATUS: blocked`. The line may use emphasis and a reason after punctuation (`STATUS: failed. Finding 2 is open`), and `VERDICT:` works as well. Under **Status words** you can change the word the line starts with and the words for each status (defaults: `success, pass, passed, approved, lgtm`; `failed, fail, changes requested, rejected`; `blocked, needs info`), so `Result: ship it` can mean success for your team. For the fallback line, `Warnings:`, `Assumptions:` and `Questions:` headings followed by bullets fill the report's lists.
- **Ask me before going on when the step reports** warnings, assumptions or open questions holds a `success` for you: the next step waits with a card such as "Review 2 warnings before Merge" (for a merge step, "…: merge PR #12?"); **Start** goes on, **Skip** stops. Off by default, so an unattended loop never stops on them.
- The same list has **deliverables, until I approve them** (#159), also on a step that only completes. The step then waits until you approve every file it added; the inbox card links to them. Without files it goes on at once. **Stop workflow** ends it; **Run step again** is for changes the agent's session could not take. Off by default.
- **Require reported tests to pass before going on** (#10) checks what the step's run reported with `report_tests` before a successful step goes on. It can ask for a minimum coverage, name suites that must be reported, and allow failing tests. A miss is stored as a `failed` report with the reason as a warning and takes the failed route, so a fix loop runs again; a step without a failed route (for example **When the run completes**) stops with a card "…: tests do not meet the gate". The results are the agent's own report, like its status: keep CI checks on the merge step as the independent check.
- A reply without a status is not guessed: the workflow stops for you (in an unattended workflow the step's agent is first asked, in the same session, to finish and give it, at most twice). Steps saved before #106 with **It gives a verdict** keep their `VERDICT: pass` / `VERDICT: fail` line: `pass` counts as success, `fail` as failed, and a `blocked` report escalates. Choosing **It reports a status** on such a step keeps its targets.
- **Run unattended (autonomous loop)** is a per-workflow switch, off by default. When it is on, steps never wait for you: every agent step is told that nobody can answer questions while it runs, so it picks the most reasonable option, reports it under assumptions and carries on; a question tool call (Claude's AskUserQuestion) is refused at once with the same instruction; and a permission set to **Ask** is refused (shown on the run) instead of waiting in the inbox, so allow what the loop's agents need. Claude steps do not even see the question tool. **Stop after refused actions** (1–50, default 5) ends a step that keeps hitting refused actions instead of letting it retry them until its budget is gone: the step stops as blocked and the card lists each refused action as "Allow …?", so you can allow it in the agent's permissions and **Continue** the run. A blocked report on any step that has no **On blocked** route asks you, whatever the step's transition. **When an action needs approval** (#111) chooses what an unattended step does with a permission set to **Ask**: **Refuse it** (default), or **Let Claude's auto mode decide**, where Claude Code's own safety classifier approves or blocks the action instead of you. Auto mode works for Claude agents on supported models (current Opus, Sonnet, Haiku 5.5 and Fable models); categories set to **Deny** and Crewfloor's guards (no push to the default branch, no force push) stay denied either way, and other runtimes refuse. Its classifier calls count toward your usage on API keys. Other workflows, chats and single runs keep asking you as before.
- When a step stopped for you, **Continue this session** on that run's page answers it in the same session and worktree, and the continuation becomes the step's run: its status moves the workflow on.
- **Escalate to me** is a target like **End the workflow**: the workflow stops on that step with a workflow card in Approvals instead of moving on, and the task shows as blocked (End would mark it done). Use it where an agent can decline the work, for example Developer `success` → QA, `failed` → Escalate to me, so a task with nothing to build never reaches QA.
- A workflow stops and puts a **workflow** card in Approvals when a step goes back more often than its loop limit (default 3), when it passes more hand-offs than its **Hand-off limit** (#215: leave it empty and Crewfloor works it out from the steps and the loop limit), when a transition goes to **Escalate to me**, or when a step run fails, is interrupted or is stopped by its budget. The task shows as blocked. **Try again** starts that step again with a new run in the same folder; **Stop workflow** ends the workflow for the task. An interrupted step is never restarted by itself.
- A step with `approvalBefore` waits for a card: **Start** releases its run, **Skip** cancels the run and the workflow but keeps the task. Stopping a step run yourself also ends the workflow for that task.
- A task waits to start its workflow until every task it depends on is done; the workflow then starts within a few seconds. A GitHub issue lists them in its description as `Depends on #12, #13` (`Blocked by #12` and `Requires #12` work too, #106); a Linear issue uses its "blocked by" relations. Set a local task's dependencies under **Depends on** in its drawer (add a task it waits for, remove one with ×), or with `PUT /api/v1/tasks/<id>/dependencies` and `{"refs": ["<task id>", …]}`; a tracker task's list shows there read-only. The waiting instance names what it waits for, for example `#12` for an issue that is not imported yet. A dependency cycle is refused; in a tracker sync the edge that closes it is skipped and shown as the source's last error.
- **Workflows** lists only open tasks (#239). A workflow with open tasks shows its steps, each with the number of tasks at it; select a step to see only those tasks. Under them are the first five open tasks, those that need you at the top, and **Show more open** for the rest. Each says where it is and who works on it, with **Open run**, **Answer** when it waits for you, and **Cancel**. A workflow with nothing open is one line; the arrow before its name opens it.
- **Cancel** ends the workflow for that task and cancels its current step run; the task keeps its status (`POST /api/v1/workflows/<id>/instances/<instance id>/cancel`).
- Finished tasks (done, failed or cancelled) are one line on the card: how many, and the last one. **Show finished** opens the **Finished** tab of the workflow's own page: one row per task, newest first, 25 at a time. Find one by name or number, or filter by result and time. **Show path** draws the way the task took through the steps. A task that ran more than once says so ("2 tries") and lists its earlier tries. To check it works: cancel an open task and see it leave the card and appear under **Finished**. The API is `GET /api/v1/workflows/<id>/finished`.
- **Run again** under **Finished** starts the workflow on that task once more; the earlier try stays as history. A trigger still starts a workflow only once per task, and a task is never in two open workflows at a time.
- A task runs a given workflow once. A workflow that has run keeps its history: disable it instead of deleting it.

### See a workflow as a diagram

**Diagram** on a workflow card opens `/workflows/<id>`, the workflow's own page with the tabs **Diagram**, **Open** and **Finished**. The diagram is the workflow drawn top to bottom in step order, from **Start** to **End** (#129). Each step is a box with what runs it (agent, role, merge gate or label) and markers for **Approval first**, **Tests gate** and **Review if reported**. Each route is an arrow with its label: `success` green, `failed` red, `blocked` amber, `yes` / `no` for a branch, `hand-off`, and no label for **When the run completes**. An arrow that skips steps curves out on the right; one that goes **Back to** an earlier step is dashed, curves out on the left and shows the loop limit. Routes that escalate go to the **Person** box, including the `blocked` report of a step with no **On blocked** route, so the diagram shows what the engine does.

- The picker above the diagram chooses whose path you see: an open task (the newest by default) or one of the last 20 finished; for an older one, use **Show path** under **Finished**. The current step is filled, the steps and arrows it went through are highlighted, and ↺ shows how often it came back to a step. It follows hand-offs live. The address names the tab and the task, so you can copy it.
- Click a step for its routes, tests gate and prompt; **Edit step** opens the editor at that step, and saving redraws the diagram. **Edit** opens the whole workflow.
- **Steps as text** under the diagram writes every step and route out, for keyboard and screen reader use.
- A workflow runs one step at a time, so there are no parallel paths to draw.

### Build a workflow on the canvas

**Edit on canvas** on a workflow's diagram page turns the diagram into an editor (#133). It is off while a task runs the workflow, because a running workflow cannot be changed. Changes stay in a draft until **Save**; **Discard** drops them, and the browser asks before you leave with unsaved changes.

- **Add a step** with the palette: click **Role step**, **Agent step**, **Open pull request**, **Merge gate**, **Branch** or **Parallel** to add it after the selected step (on that step's first route, so it slots in between), or drag it onto the canvas to place it there. The **+** on an arrow inserts a step on that route.
- **Draw a route** from one of a step's chips (`done`, `success`, `failed`, `blocked`, `hand-off`, `yes`, `no`) to the top of another step, to **End** or to **Person**. Drop it on an empty spot to create a new step there. Drag **Start**'s chip to another step to make it the first step. Click an arrow and press Delete to remove its routes, or drag its end to another step.
- **The order follows the routes.** On save the steps are ordered from Start along their routes, and a route to the same or an earlier step is saved as **Back to** (it counts toward the loop limit). A step no route reaches is marked "not reachable" and saved last.
- **Edit a step** by clicking it: the step form opens next to the canvas. Renaming a step updates every route to it and keeps its history, also for a step that has run (the list editor keeps ids too). Remove a step with its trash button or Delete; the routes to it are cleared.
- **Move steps** by dragging them, or with the arrow keys on a focused step. Positions are saved with the workflow; **Auto layout** clears them.
- **Undo** and **Redo** (Ctrl/Cmd+Z, Shift+Ctrl/Cmd+Z) cover the last 50 changes. A step with a problem shows a dashed border and the reason, and Save waits until every step is valid.
- Workflow settings (name, trigger, limits, unattended) stay in **Edit**. The API takes the same changes: `PUT /api/v1/workflows/<id>` steps may carry their `id` (matched first, so a rename keeps history) and `canvas: {x, y}`.

### Branch on a task label

Add a step with **Runs on → Branch on a label (no agent)** to route a task by one of its labels, for example `needs-design` to a design step first and everything else straight to Developer. Fill in **Task has the label**, then where to go **If it has it** and **If not** (a later step, back to an earlier one, or the end). The branch starts no run: when the workflow reaches it, it reads the task's labels at that moment (ignoring case) and goes on in the same tick. Activity shows the check on the next hand-off, for example "needs-scoping: yes · Workflow → Ada: Scope (idle)". A task's labels are its board labels: imported from the tracker and changed on the board if you edit them (#93); a local task has the labels you gave it (#70), and one without labels takes **If not**. A branch counts toward the hand-off limit like any other step. To test several labels, chain two branch steps.

### Run checks in parallel

Add a step with **Runs on → Run branches in parallel** when independent checks need not wait for each other, for example Developer → **Checks** [QA ‖ Security] → Merge. Give each of the 2 to 5 branches a name, who runs it (a role or a fixed agent) and its own prompt; `{{handoff}}` is the previous step's report, as in any step. When the workflow reaches the step, every branch starts at once in the step's worktree. Branches may read the code but not edit it: Crewfloor denies writing for them whatever their agent allows (a shell command can still change files when the agent may run commands, so give reviewers `Run commands: Ask` or `Deny` if that matters).

The step goes on only when every branch has ended, even if one of them failed early, so the next step gets all the findings at once. With **When the step ends → It reports a status**, any blocked branch makes the step blocked, then any failed branch makes it failed, else it succeeded; route those as for any step (for example **On failed → Back to: Developer**, which runs every branch again on the next visit). The next step's `{{handoff}}` holds each branch's report under its own heading. A branch whose run crashed or was interrupted stops the workflow on that run: **Try again** (or **Continue** on the run) runs only that branch, and the others keep their results. **Ask for approval before this step** asks once for the whole group. The diagram shows each branch's state on the step while it runs, and **Cancel** on the task stops every branch.

### Let agents push and open pull requests

Agents push branches and open pull requests with `git` and `gh` on the runner host, using the host's `GITHUB_TOKEN`. A token made only for importing issues cannot push: give the [fine-grained token](https://github.com/settings/personal-access-tokens) access to the repository with **Contents: Read and write**, **Pull requests: Read and write** and, for a GitHub task source, **Issues: Read and write**. A workflow's merge step also reads the pull request's check runs, and GitHub serves check runs only to GitHub Apps and classic tokens, not to fine-grained tokens: with a fine-grained token the merge stops with "GitHub 403 … check-runs … Resource not accessible by personal access token". To merge from a workflow, use a [classic token](https://github.com/settings/tokens) with the **repo** scope as `GITHUB_TOKEN` (the GitHub App connection, #8, will replace it). If `git push` uses HTTPS, run `gh auth setup-git` once so Git takes its credentials from `gh`. Restart the runner after changing the token. If a push fails with 403, fix the token instead of approving an agent's request to use another login: your own `gh` login may reach every repository you can.

### Let Crewfloor open the pull request

Add a step with **Runs on → Open the pull request (no agent)** after the step that does the work (#279). Crewfloor then pushes the branch and opens the pull or merge request itself, on GitHub, GitLab and Bitbucket Cloud. The agent needs no `gh`, no push permission and no instruction about links; it only has to commit. A usual order is Developer → Open the pull request → Review → Merge.

- **Branch:** the one the steps before it worked on. The pull request goes into the default branch of the code host.
- **Coming back:** when a review sends the task back to the Developer and it reaches this step again, Crewfloor pushes to the same pull request and opens no second one.
- **Title and text:** the task's title, the summary of the step before it and the task's link. Known secrets are removed and `@names` notify nobody. A pull request that is already open keeps its text.
- **As whom:** with the token the merge step uses, so the connection needs **Contents** and **Pull requests** read and write. Without one, the runner's own sign-in.
- **Not committed:** Crewfloor commits nothing. Files that were left out are named on the run and handed to the next step.
- **It stops with a card** when there is no `origin`, when the work is on the default branch (let the project's runs use a separate worktree), when there is no new commit, or when the code host has commits on that branch that the folder lacks. It never forces a push. **Try again** repeats the step.
- **Git hooks** of the folder do not run for this push, because an agent can write them and they would see the token. A repository that uses Git LFS needs its hook, so let the agent push there.

To check it works: run a task through such a workflow, open the step's run and follow its link.

### Merge the pull request at the end of a workflow

Add a step with **Runs on → Merge the pull request (no agent)** after the step that opens the pull request. A step before it must print the full pull request URL: the gate looks in the previous step first, then in earlier steps, so a reviewer that only says "PR #412" is fine when the Developer printed the link. The task can come from any source (GitHub, Linear, Jira, Asana, Notion or a local task, #69). For a GitHub Issues task the gate looks for a pull request of that repository and merges with the source's token. For any other task it takes the last pull or merge request link the step printed (`https://github.com/<owner>/<repo>/pull/<n>`, a GitLab merge request, see [Merge GitLab merge requests](#merge-gitlab-merge-requests), or a Bitbucket pull request, see [Merge Bitbucket pull requests](#merge-bitbucket-pull-requests)), merges with the project's **Code host connection** or, when none is picked, the runner host's `GITHUB_TOKEN`, or its `gh` sign-in when that is not set (what agents push with), and refuses with "The pull request is in …, but this project's origin is …" unless that repository is the project's `origin` remote, so an agent cannot point the merge at another repository. Choose the project's merge policy and method in **Settings → Projects**:

- **Merge after a passing review** (default): when the previous step reported `success` (or, on an older step, `VERDICT: pass`), the host runner merges the pull request with the project's method (squash by default).
- **Ask me before merging**: an Approvals card "Merge PR #n?" waits; **Allow** merges, **Deny** stops the workflow.

In the same dialog, **Required checks** takes check names separated by commas (for example `sf-validate, tests`). The merge is refused with "Check sf-validate has not run" until every named check has run on the pull request head and succeeded; a missing check counts as failed. Empty (the default) keeps today's rule: every check that exists must be green. Only GitHub check runs count, not older commit statuses.

**Wait for running checks (minutes)** (default 60) covers a review that ends before CI does. While checks on the pull request head are still queued or running, or a required check has not started yet, and none is red, the workflow card shows **waiting for checks** and the merge is tried again every minute without a card. Once everything is green it merges; a red check stops at once; still running after the set time, it stops with "Checks still running after 60 min" and the names. `0` refuses at once while checks run (the behaviour before #66). In a batch, a task waiting for checks counts as waiting, not escalated. To check it works: let a review pass while CI still runs and watch the merge happen about a minute after CI turns green.

The runner refuses and the workflow waits with a "Merge failed" card when the pull request head is not the commit the reviewer worked on, when a check is not green, or when GitHub rejects the merge. **Try again** merges the pull request's current head (checks must still be green). To check it works: run a task to a passing review and watch the pull request merge once, then the task turn done.

**Before you start:** when the step that opens or merges the pull request cannot work, the workflow's card and page and the task's **Start workflow** say so (#276): the project has no `origin` remote, or there is no token for its code host, neither a fitting **Code host connection** nor one on the runner. You can start anyway and add the connection while the agents work. The runner looks at each project about every ten minutes, so a remote or sign-in you just added takes that long to count; a connection you pick counts at once.

#### Post review results on the pull request

Crewfloor posts what a review step reports as one comment on the pull or merge request (#276), on GitHub, GitLab and Bitbucket Cloud. The agent needs no command permission for it and no instruction to do it.

- **Which steps:** a step that reports a status and either sends failed work back to an earlier step or leads to the merge step. A `blocked` report stays in Crewfloor, because it asks you something.
- **What is posted:** the step and its result (**passed** or **needs work**), the agent's name, its summary, warnings and open questions, and its reply, at most 30,000 characters. Known secrets are removed, `@names` notify nobody, and a line such as `/merge` runs nothing. Everyone who can read the pull request can read the comment.
- **As whom:** with the token the merge step uses, so the comment shows that account.
- **If it cannot be posted**, the run says why and the workflow goes on.
- **Switch:** **Post review results on the pull request** in the project's settings (**Settings → Projects**). It is on for new projects and off for projects made before it existed. Leave it off when your agents already comment, or every review shows twice.

To check it works: switch it on, run a task through a workflow with a review step, and look for the comment on the pull request.

#### Send the pull request back to be fixed

On GitHub, the merge step can send work back instead of stopping (#178). Open the merge step and set **If the pull request needs work**, for example to **Back to: Developer**. The default, **Stop and ask me**, keeps the card.

- **What goes back:** a red check, a review that requests changes, an open (unresolved) review comment, or a conflict with the base branch. Running checks are waited for first, so everything goes back together. The agent gets the names and links, the end of the log of up to 5 failed GitHub Actions jobs, and each comment with its file and line. The hand-off says why, for example "Merge → Ada: Develop (idle) · check test failed".
- **Whose comments count:** people with write access to the repository, and the bots you name in the project's **Review bots that count** (Settings → Projects, for example `coderabbitai`). Nobody else's comment reaches the agent. This includes a review that one of your agents posts with your GitHub login.
- **A comment goes back once.** Crewfloor does not reply to comments or resolve them. After a round, the same comment no longer holds the merge, unless someone answers in its thread. If your branch protection requires resolved conversations, GitHub still refuses and you get a card.
- **Limits:** each round counts for the **Loop limit** and the **Hand-off limit**. The editor says when a hand-off limit you set is too low for the workflow. At a limit the workflow stops with one card that names the last cause.
- **Send back to …** on the "Merge PR #n?" and "Merge failed" cards starts a round yourself, also past the limits.
- **Still a card:** no permission, GitHub unreachable, a closed pull request, or a head nobody reviewed. If review comments cannot be read and nothing else is wrong, the step stops instead of merging over them.

A GitHub App made before this needs **Actions: read** for the logs; without it the agent gets the check's name and link only. GitLab and Bitbucket keep the card for now. To check it works: set the way back, let a check fail on the pull request, and watch the task return to the Developer with the log in its prompt.

### Connect GitHub with a GitHub App

Instead of a personal token, Crewfloor can use your own GitHub App (#8): every merge, revert check and Issues sync then gets a token for one repository that expires within an hour.

**The quick way:** in **Settings → Connections**, click **Create GitHub App**, give it a name (unique on GitHub) and optionally an organization, and **Continue on GitHub**. GitHub shows the App with the right permissions already filled in; create it, and GitHub sends you back to Crewfloor. The runner fetches the new App, seals its private key to its own key (the API never sees it) and adds a **GitHub App** connection; the page then links to **Install it on your repositories**. This needs the runner online and `WEB_ORIGIN` set to the address you open Crewfloor at, because GitHub sends you back there. The link from GitHub works once, within an hour.

**By hand:**

1. On GitHub, **Settings → Developer settings → GitHub Apps → New GitHub App**. Turn webhooks off. Repository permissions: **Contents** read and write, **Pull requests** read and write, **Issues** read and write, **Checks** read, **Commit statuses** read, **Actions** read (Metadata read is added for you).
2. Note the **App ID**, generate a **private key** (a `.pem` file), and **Install App** on the repositories Crewfloor should reach.
3. In **Settings → Connections**, add a connection of kind **GitHub App**, enter the App ID and paste the whole private key (or name a host variable holding it; a one-line value with `\n` works). **Test** shows `<app>[bot]` and the account that owns the App.
4. Use it like a GitHub token: pick it under **Code host connection** on a project, or as the connection of a GitHub task source.

If the App is not installed on a repository, the merge stops with "The GitHub App is not installed on owner/repo". Runs of that project get their own token too (#8): it reaches only the project's repository, `git` and `gh` use it instead of the host's GitHub login, commits are authored by `<app>[bot]`, and it is revoked when the run ends. A run whose `origin` is not on github.com goes ahead without it and says so. `gh` keeps the token it got at the start, so a `gh` call more than an hour into a run fails; `git` always gets a fresh one. To check it works: run a task that pushes a branch and opens a pull request, and see the commits and the pull request by the App's bot, then the merge.

### Merge GitLab merge requests

The merge step works with GitLab too (#75): gitlab.com and self-managed servers.

**With OAuth (#77):** sign in to GitLab instead of pasting a token; the runner renews the sign-in by itself.

- In GitLab, create an application (**Edit profile → Access → Applications**, a group's **Settings → Applications**, or the admin area): confidential, redirect URI `<WEB_ORIGIN>/api/v1/oauth/callback/gitlab`, scopes **api** and **write_repository**.
- Put its ID and secret in the host `.env` as `GITLAB_OAUTH_CLIENT_ID` and `GITLAB_OAUTH_CLIENT_SECRET`; for a self-managed server also `GITLAB_OAUTH_BASE_URL` (for example `https://gitlab.example.com`). Restart the runner.
- In **Settings → Connections**, click **Connect with GitLab** and approve, then do step 3 (pick it under **Code host connection**). **Remove** also ends the access at GitLab.
- Runs of that project push and open merge requests as the signed-in account; skip step 4. The project's `origin` must be on that server. `git` always gets the current token. `glab` works too, but it keeps the token it got at the start: GitLab ends that one after two hours or at the next renewal, so in a long run use `git push -o merge_request.create` or read the current token from `$GITLAB_TOKEN_FILE` (send it as `Authorization: Bearer`). Commits keep the host's Git name and email.
- The sign-in reaches every project that person can reach; GitLab cannot limit it to one. Sign in with a separate account that is a member of the needed projects only, or use a project access token as below.

**With an access token:**

1. In GitLab, create an access token with the **api** scope (a project access token with the **Developer** role or higher is enough; `read_api` cannot merge).
2. In **Settings → Connections**, add a connection of kind **GitLab access token**, paste the token (or name a host variable such as `GITLAB_TOKEN`), and for a self-managed server enter its URL (for example `https://gitlab.example.com`; leave it empty for gitlab.com). **Test** shows the token's user.
3. In **Settings → Projects**, open the project and pick that connection under **Code host connection**. Without one, gitlab.com merge requests use the runner host's `GITLAB_TOKEN`; a self-managed one stops with "Pick a GitLab connection for this project".
4. Let agents push and open merge requests: on the runner host, set `GITLAB_TOKEN` (and `GITLAB_HOST` for a self-managed server) for `glab`, run `glab auth login` once or use an https remote with the token, and have the step that opens the merge request print its full link (`https://gitlab.com/<group>/<project>/-/merge_requests/<n>`).

The gate applies the same rules as on GitHub: the reviewed head, the required checks (GitLab job and external status names; a job allowed to fail does not block), waiting for running pipelines, and GitLab's own `sha` guard. Choose **Squash** or **Merge commit** as the method; **Rebase** is refused on GitLab (set fast-forward merges in the GitLab project instead). GitLab's own rules still apply: missing approvals, open threads, conflicts or a draft stop the merge with "GitLab cannot merge !n yet". The token only ever goes to the connection's server, and a merge request on a server no GitLab connection names is never merged. To check it works: run a task whose step opens a merge request, let the review pass, and watch the merge request merge and the hourly revert check pick up a later **Revert** merge request.

### Merge Bitbucket pull requests

The merge step works with Bitbucket Cloud too (#76); Bitbucket Data Center is not covered.

**With OAuth (#77):** sign in to Bitbucket instead of pasting a token; the runner renews the sign-in by itself.

- In Bitbucket, **Workspace settings → OAuth consumers → Add consumer**: tick **This is a private consumer**, callback URL `<WEB_ORIGIN>/api/v1/oauth/callback/bitbucket`, permissions **Account: Read**, **Repositories: Write** and **Pull requests: Write**.
- Put its key and secret in the host `.env` as `BITBUCKET_OAUTH_CLIENT_ID` and `BITBUCKET_OAUTH_CLIENT_SECRET`, and restart the runner.
- In **Settings → Connections**, click **Connect with Bitbucket** and approve, then do step 3 (pick it under **Code host connection**).
- Runs of that project push as the signed-in account; skip the remote setup in step 4. `git` always gets the current token. The step that opens the pull request uses the REST call from step 4 with `$BITBUCKET_TOKEN`, the token from the run's start; it is valid for two hours at most, and `$BITBUCKET_TOKEN_FILE` always holds the current one.
- The sign-in reaches every repository that person can reach, so a separate account is safer here too. **Remove** deletes the tokens in Crewfloor only; to end the access at Bitbucket, delete the OAuth consumer. A sign-in unused for three months expires: **Reconnect** then.

**With a token:**

1. Create a token: an [API token with scopes](https://support.atlassian.com/bitbucket-cloud/docs/using-api-tokens/) (Atlassian account → Security → **Create API token with scopes**, app Bitbucket) with repository read/write and pull request read/write, or a workspace, project or repository access token with the same permissions. App passwords no longer work on Bitbucket Cloud.
2. In **Settings → Connections**, add a connection of kind **Bitbucket API or access token** and paste the token (or name a host variable such as `BITBUCKET_TOKEN`). **Test** lists one repository the token sees.
3. In **Settings → Projects**, pick it under **Code host connection**. Without one, the runner host's `BITBUCKET_TOKEN` is used.
4. Let agents push and open pull requests: an https remote with the username `x-bitbucket-api-token-auth` and the token as the password, and a step that opens the pull request with the REST API (`POST https://api.bitbucket.org/2.0/repositories/<workspace>/<repo>/pullrequests` with `Authorization: Bearer $BITBUCKET_TOKEN`) and prints the full link (`https://bitbucket.org/<workspace>/<repo>/pull-requests/<n>`).

Same rules as on GitHub: the reviewed head, required checks (build status names or keys), waiting for running builds. Bitbucket's merge call cannot be tied to a commit, so the gate reads the head once more right before merging and refuses if it moved. Choose **Squash** or **Merge commit**; **Rebase** is refused. Bitbucket's own merge checks (approvals, conflicts) stop the merge with "Bitbucket cannot merge #n yet". A merge Bitbucket keeps running for more than 30 seconds stops with "try again in a minute"; **Try again** is safe, an already merged pull request counts as done. To check it works: run a task whose step opens a pull request, let the review pass, and watch it merge.

### Run a backlog through a workflow

On **Tasks**, **More actions → Run backlog** opens a dialog: pick **All tasks** (the default: every task on the board, local and imported, #93) or one task source, a milestone number and/or a label (empty means any), one of the project's enabled workflows, how many tasks may run at once (default 2) and optionally **Stop after** a number of tasks (empty means no limit). **Preview** shows the tasks on the board that match: the order they will start in (dependencies first, then by [priority](#task-priority), then by issue number; Linear, Notion and local tasks follow in the order they were added) and the skipped ones with the reason (already done, labelled with a hold label, in another batch, already ran this workflow). **Hold labels** (comma separated) keeps tasks with any of those labels out of this batch; it starts from **Settings → Policies → Batch hold labels** (#106), which is empty on a new install, so nothing is held back until you name a label such as `on-hold`. Installs that had tasks before #106 keep `manual, gate` there. Through the API, `"excludeLabels": […]` sets a batch's own list, and `PUT /api/v1/settings/batch-hold-labels` with `{"labels": […]}` changes the setting. **Start** starts the batch; **Back** discards the preview.

One line above the board and the list says what runs or is paused; **Show** opens **Goals**, where a goal's batch is on the goal and other batches are under **Backlog runs**, with the finished ones folded as past batches: done out of the tasks it runs, how many are running, waiting (for a free agent or a task's earlier run) and escalated, the pause reason, and **Pause**, **Resume** and **Cancel batch**. To check a batch, compare its counts with the workflow cards in Approvals and the batch events in Activity; a cancelled or done batch keeps its final counts among the past batches.

The same works through the API: `POST /api/v1/batches` with `{"sourceId", "projectId", "workflowId", "filter": {"milestone": 3}}` (or `labels`, or issue `numbers`) returns the preview, `POST /api/v1/batches/<id>/start` starts it (or add `"start": true`), and `GET /api/v1/batches` lists the latest batches with their counts.

- **Stop after** (`"maxTasks"`, #93) caps how many tasks the batch takes (skipped tasks don't count). A batch that took its number ends **done** once they finish, rolling or not. With **All tasks**, a parallel limit of 1 and **Stop after 3**, the batch works through the next three tasks of your board one by one, whichever tool they came from.
- The **Local** source works too (#70): give local tasks labels in **New task** or **Edit** (comma separated; remove one with × in the task drawer, or `PATCH /api/v1/tasks/<id>` with `{"labels": […]}`), then filter the batch by a label. Local tasks have no milestone, so the field is hidden for that source; they keep their creation order unless their priority or **Depends on** says otherwise. Imported tasks take labels the same way (#93), so you can, for example, add one of your hold labels to a Linear issue on the board to keep it out of batches.
- At most two tasks of the batch run at a time (`maxParallel`); the next starts when one ends. A task starts only after the tasks it depends on are done.
- The batch pauses after two escalations (`maxEscalations`), when the kill switch holds its agents, when one of its runs hits a budget, or when every remaining task waits on a dependency that is not done. A **Batch paused** card in Approvals offers Resume (allow) and Cancel (reject); `POST /api/v1/batches/<id>/pause`, `/resume` and `/cancel` do the same. Cancel starts nothing new; tasks already running finish unless you stop them.
- A task whose run stopped at the provider's usage limit (#100) waits instead of escalating: the batch shows **Waiting for the usage limit to reset at …**, and the batch picks the task up again after the reset, even when the earlier attempt was cancelled.
- An issue labelled after the batch was created keeps its place; new issues do not join a running batch, unless it is rolling (below).
- **Keep picking up new issues that match** (`"rolling": true`, #65) makes the batch stay open: within about a minute after a sync imports a new matching issue (or one that now matches, such as an issue whose hold label was removed), it joins at the end in dependency order and starts when a slot is free, before waiting tasks with a lower priority. A rolling batch may start empty, shows **Rolling · waiting for new issues** when idle and never ends `done`; only **Cancel batch** ends it. Pause, Resume, escalations, budget and the kill switch work as above. With a parallel limit of 1, a rolling batch over a label of your choice works through your issues one by one, unattended: label an issue to feed it. To check it works: start a rolling batch, open a matching issue on GitHub and watch it appear after the next sync.

## Talk to the CEO

Type what you want in plain language in the command bar at the bottom of **Office** and press **Send** or Enter, for example "ship dark mode for the settings page and write a release note". **Shift+Enter** starts a new line; the bar grows with long text, then scrolls. Pick a project in the project switcher first when you have more than one. The **CEO** tab opens and shows **CEO is thinking…** while the CEO agent splits your message into tasks for your agents, roles and workflows. The CEO sees agent names, roles, workflow names and triggers, and open tasks with their id, source key (a Linear identifier such as `ALP-12`, a GitHub `#12`, a Jira key; none for local, Asana or Notion tasks), status, labels, milestone and what they wait on, and your active goals with their progress; never transcripts, connections or credentials. The CEO is an ordinary agent named **CEO** on **Agents** (OpenRouter by default); choose its model and connection there.

The plan arrives as a card. Nothing is created yet: edit a task's title or brief, **Remove** tasks you do not want, then select **Create N tasks** (the tasks are created and their agents or workflows start) or **Dismiss**. A line on the card says why it waits for you, for example "plan has 8 tasks, limit 5".

To speak instead of typing, hold the microphone button next to **Send** (or hold **Alt+V**, or hold **Space** while the command bar is empty) and talk; **Listening…** shows while it records. When you let go, the words appear in the command bar. Nothing is sent until you press **Send** or Enter, so you can fix the text first. The browser asks for the microphone the first time. Speech is turned into text by your browser (Chrome, Edge or Safari; some browsers use their own online speech service for this). Firefox has no speech recognition, so the button stays off there.

To start work on a task you already have, name it: "pick up ALP-444" (any case) or "work on the next task". The CEO then starts that existing task and creates no new task. When an enabled workflow of the project has a trigger that takes the task's source, the task always goes to that workflow, even if the CEO named a single agent; the card shows **Existing task · ALP-444**. "The next task" is the open task nobody is working on and that waits on nothing, preferring tasks that block others, then the lowest milestone, then the oldest. A task that already has an open workflow or a live run is left as it was, and the card says so. When the CEO splits new work into steps that must wait for each other, the later steps go through a workflow, which waits for the earlier task to be done. A workflow's status trigger also skips a task that already has a live run started from the board or by the CEO, so the same work never runs twice. Keys of Linear and Jira tasks synced before this change arrive with the next sync.

To run a whole goal, name it: "finish the goal Launch the beta" (#156). The CEO proposes one card with **Run goal** and creates no task: it lists the tasks that would run, in order, and the skipped ones with the reason. Choose the **Workflow** (filled in when you named one or the project has only one) and the **Parallel limit**, then select **Run goal**. That starts the same batch as the button on the goal, in the goal's project ([Run a goal](#run-a-goal)); the CEO does not follow it, so pauses and escalations come to **Approvals** as usual. A goal run always waits for this card, even in a project that creates CEO plans without asking. If the goal cannot run, the card says why. **Undo** cancels the batch: tasks already started finish, the rest stay on the board. To check it works: link a local task to a goal, send "finish the goal <title>", select **Run goal** and watch the batch on **Tasks**.

Type `@` at the start of the message to list your agents, keep typing to narrow the list (`@Li` finds Linus) and pick one with Enter, Tab or a click; Escape closes the list. Start the message with `@Name` (for example `@Ada fix the login form`) to skip the CEO: a task for that agent is created and starts at once, and the app reports **Task created for Ada**. Names match case-insensitively; the longest name wins.

To let plans start without the card, open **Settings → Projects** and tick **Create CEO plans without asking**, with a limit of 1–20 tasks (default 5). A plan is then created at once only when every task's project allows it, the plan fits the smallest limit, every target exists and is enabled, and no target is paused. Such a card says **Created automatically**. **Undo** on a created plan cancels the tasks whose run has not started yet and lists the ones that already started; those keep running.

The **CEO** tab keeps every plan, grouped by day. To check it works: send `@Name check the build` to an agent and see the task on **Tasks** and its run on **Runs**; then send a goal without `@` and watch a card appear in the CEO tab; then send "pick up <a synced task's key>" and check that **Tasks** has no new card and the task's workflow run starts. If the tab says **The CEO finished without a plan**, open the CEO's run on **Runs** to see why (often a missing OpenRouter key).

## Chat with an agent

Open **Chat** in the rail (or **Chat** in an agent's panel) to talk to one agent in a thread. Pick the agent, type a message and press **Send** (⌘↵). The box grows with your text. You can also pick the agent in the message box: type `@` at its start and choose from the list. In a new chat that switches the chat to that agent, and a message sent as `@Name do X` goes to that agent; in a chat that has started it opens a new chat, because a chat stays with one agent. A new chat works in the project chosen in the top bar; with **All projects** you pick the project next to the agent. Each message is an ordinary run: it waits for one of the two run slots, reserves its budget, asks for approvals and shows on **Runs**. Claude and Codex agents keep working in the same session and worktree; OpenRouter agents get the earlier replies as context (no files, shell or worktree).

- **Model** and **Think** (Default, Low, Medium, High) apply to the next message and stay until you change them. Default uses the agent's own level. Each reply's footer shows what the provider actually got, for example "Think High → Medium (model maximum)" or "Think not supported".
- While a reply is under way, **Send after this reply** keeps your message and sends it when the reply is done (#224), with the Model and Think you picked. Until then you can edit or remove it. **Stop** cancels the run; the message then stays unsent. An approval appears in the thread and in **Approvals**; decide in either place.
- If the runner stopped during a reply, the thread shows an interrupted box and Send stays off: nothing is replayed. Open the run to inspect the worktree, then continue or retry there.
- **Runs** in the thread header lists the conversation's runs. **Archive** hides a conversation under the **Archived** filter; **Unarchive** to continue it.
- Replies stay readable after event retention removes the run's events; tool chips then disappear.

## Let agents act in Crewfloor

Every agent run, on every runtime, gets a built-in MCP server named `crewfloor`. You do not grant it on **Apps (MCP)**; it acts only on the run's own task and only while the run is active. Its tools:

| Tool               | What the agent does with it                                                                                                                                                                                                                                                                               |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read_task`        | Reads the task's title, brief, status, link, its newest 20 tracker comments (quoted, marked as untrusted data the agent must not obey) and the previous workflow step's hand-off.                                                                                                                         |
| `report_progress`  | Posts a progress note (text, optional percent) on the run.                                                                                                                                                                                                                                                |
| `report_tests`     | Reports one test suite's results (passed, failed, skipped, optional coverage, failing test names and the command) as the test runner printed them. Reporting the suite again replaces it; at most 20 suites per run. The run page shows them under **Tests**, and a workflow step can require them (#10). |
| `add_deliverable`  | Hands you a finished file: a file from the run's folder, or text with a file name (the only way for an OpenRouter agent). See **Review deliverables** below.                                                                                                                                              |
| `comment`          | Posts a note on the run; on a GitHub or Linear task it is also sent to the issue as a comment.                                                                                                                                                                                                            |
| `handoff`          | Reports the step and hands the work on: a `status` (`success`, `failed`, `blocked`), a summary, optional warnings, assumptions, questions and artifacts, a target step and data (`verdict` `pass`/`fail` still works). Once per run; the run ends after that turn and the workflow moves on.              |
| `assign_task`      | Creates a sub-task under the run's task and queues a run for an agent or a role. It follows the agent's **external** permission: allowed, refused, or a card in Approvals that the agent waits for.                                                                                                       |
| `request_approval` | Asks you a question (with optional choices) as a card in Approvals. The agent waits until you answer; the run shows as waiting meanwhile.                                                                                                                                                                 |
| `install_program`  | Asks you whether to install a program that is missing on the runner's machine, and installs it after you approve.                                                                                                                                                                                         |
| `suggest_note`     | Suggests a short note for its next tasks in the project, at most 3 per run (see **Notes an agent keeps**). It does not wait for you. Agents with **Suggest notes** off do not get this tool.                                                                                                              |

To check it, open a run of an agent and look at its events: the tool calls show as `mcp__crewfloor__…`, progress notes and comments appear as messages, and a hand-off appears before the run ends. The provider never sees the runner's token or the run's token in its environment; they reach only the `crewfloor` server. A run started before this feature, or a call after the run ended, is refused.

### Review deliverables

A report, a draft or an image that an agent hands over (#159) shows under **Deliverables** on its task and on its run. It is stored in Crewfloor's database, so it also opens when the runner is offline, and the normal backup includes it.

- **Open** shows Markdown, plain text and PNG, JPEG, WebP or GIF images. Every other type, HTML, SVG and PDF included, is only downloaded.
- **Approve** accepts the newest version. It does not finish the task: once all files are approved and no workflow is open, the task offers **Mark as done**.
- **Request changes** sends your note to the agent, which continues the same session. If it cannot (an OpenRouter agent, a run that is still working, a workflow at another step), the note becomes a comment on the task and the dialog says so. On a tracker task that comment goes to the tracker.
- The same file name on the same task becomes a new version that waits for you again; older versions stay under it. The same content again adds nothing.

A file can be at most 10 MB, and a run can add 20. Files outside the run's folder, `.env` files and the runner's own credential files are refused. Other files are stored exactly as the agent wrote them, without redaction. Viewers can open files but not decide.

To try it, start a run on a task with "Write a one-page summary in summary.md and add it as a deliverable", then open the task.

## Connect other agents

The same personal token also calls the Crewfloor REST API from scripts and CI (`Authorization: Bearer $CREWFLOOR_TOKEN`); see [API.md](API.md) for scopes, limits and examples.

Agents you run outside Crewfloor, such as Claude Code, Codex or Cursor in your own terminal, can create, read and start Crewfloor tasks through its MCP endpoint at `http://localhost:4310/mcp` (reachable from this computer only). On a hosted instance the endpoint is `https://<your-domain>/mcp`; the setup snippets Crewfloor shows after you create a token already use the right address. Each agent signs in with a personal API token.

### Create a token

1. Open **Settings → API tokens** and select **Create token**.
2. Give it a name that says where you use it, for example "Claude Code on my laptop".
3. Pick its scopes and when it expires (30 days, 90 days or never; 90 days is the default).
4. Select **Create token**, then **Copy** the token. Crewfloor stores only a hash of it and cannot show it again. If you lose it, revoke it and create a new one.
5. Put the token in your shell profile, for example `export CREWFLOOR_TOKEN=cf_pat_…` in `~/.zshrc`, and open a new terminal. The setup below reads it from that variable, so the token never sits in a config file.

| Scope              | Lets the agent                                                          |
| ------------------ | ----------------------------------------------------------------------- |
| `read`             | List projects, agents, tasks, workflows, goals and approvals; read runs |
| `tasks:write`      | Create and update tasks and comment on them                             |
| `runs:write`       | Start a task or a workflow and cancel a run                             |
| `approvals:decide` | Allow or deny an approval request (never "always allow")                |

New tokens get `read`, `tasks:write` and `runs:write`. `approvals:decide` is off unless you tick it: an agent with it can approve its own work. Budgets, caps and the kill switch apply to runs an outside agent starts, as to any other run. Every change an outside agent makes shows in **Activity** under the token's name.

### Claude Code

```bash
claude mcp add --transport http crewfloor http://localhost:4310/mcp --header "Authorization: Bearer $CREWFLOOR_TOKEN"
claude mcp list
```

`claude mcp list` shows `crewfloor` as connected.

### Codex

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.crewfloor]
url = "http://localhost:4310/mcp"
bearer_token_env_var = "CREWFLOOR_TOKEN"
```

### Cursor

Add to `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project):

```json
{
  "mcpServers": {
    "crewfloor": {
      "url": "http://localhost:4310/mcp",
      "headers": { "Authorization": "Bearer ${env:CREWFLOOR_TOKEN}" }
    }
  }
}
```

Cursor reads `${env:CREWFLOOR_TOKEN}` from the environment it was started in. If Crewfloor shows as not connected, quit Cursor and start it from a terminal where the variable is set (`cursor .`). See [Cursor's MCP docs](https://cursor.com/docs/mcp).

### Revoke a token

In **Settings → API tokens**, select **Revoke** on the token's row. The next call with it is refused. Expired tokens are refused the same way. Crewfloor's own agent runs never get your token; they use the built-in server described in [Let agents act in Crewfloor](#let-agents-act-in-crewfloor).

## Observe sessions started elsewhere

**External sessions → Local agent monitoring** enables Claude Code, Codex, and Cursor monitoring across all local projects on this Mac. You do not need to register each project: its path appears with the observed session. These discovered folders are not automatically authorized for managed execution.

Select **Enable Claude**, **Enable Codex**, or **Enable Cursor** while the native host runner is online. The runner merges observation hooks into the provider's global settings and backs up existing files. The UI reports installation once the runner acknowledges it. Restart existing sessions to load the hooks; Codex may ask you to review and trust the new hooks. Provider policy or disabled hooks can prevent reporting even when hooks are installed.

For terminal setup, run `pnpm observe:local --enable` to enable all three providers, or `pnpm observe:local --disable` to remove this application's global hooks. External sessions also supports disabling each provider. Disabling stops cached global hooks from reporting immediately. Existing provider hooks and permission rules are preserved.

Find sessions in **External sessions → Local agents**. Each row shows the provider, project path, latest activity, evidence age, and observed status. Expand a row to see its most recent 30 activity events, Claude's rendered assistant response at each response boundary, and any explicitly identified subagents. Activity includes prompts submitted, tools started/finished, approval requests where supported, response boundaries, and interruptions/errors where reported. Claude Code hooks expose a completed assistant response, not token-by-token deltas. A finished response means **idle**, not that the user's task is complete. After one minute without evidence, status becomes **unknown**; a long tool call or reasoning interval can therefore appear stale while work continues.

At the default **Status only** capture level, monitoring collects activity metadata and Claude's rendered assistant responses, but not prompts, tool arguments/results, or transcripts. Assistant responses are redacted using the application's credential filters and retained with observation events. It does not estimate completion percentages or token usage. Cursor can only show subagent relationships when its hook payload includes their identifiers. Restarting or connecting hooks does not reconstruct earlier tool activity. With Codex monitoring enabled, the runner also refreshes the most recent 100 stored threads across projects every minute; these remain history with unknown status and cannot replace hook evidence.

Select a session's title to read its conversation. It opens at the newest messages; **Load earlier messages** goes back. At the **Full transcript** capture level, **Load transcript** reads the whole conversation of a Claude Code or Codex session from this computer, also for Codex history and for sessions from before you enabled monitoring. It works while monitoring is disabled.

Fresh local sessions also appear as read-only cards on **Tasks**. Running agents map to **In progress**, approval/error/interruption states map to **Blocked**, and an idle response maps to **Ready for review**. These cards disappear after the one-minute freshness window and never create or update product task records. Select **View agent details** to jump to the session on **External sessions**.

The implementation follows the official [Claude Code hooks reference](https://code.claude.com/docs/en/hooks), [Codex hooks reference](https://developers.openai.com/codex/hooks), and [Cursor hooks reference](https://cursor.com/docs/hooks). Hook availability depends on the installed provider version and policy.

In **Settings → Projects**, you can connect activity from provider sessions started outside Crewfloor:

- **Discover Codex history** registers that project for periodic history refresh. Stored threads appear with unknown status because history alone does not prove current activity.
- **Connect Claude hooks** opens an explanation of project observation. Select **Enable project observation** to add lifecycle hooks to the project's Claude local settings. Existing settings are preserved and backed up. Start a new Claude Code session or restart an existing one so it loads the hooks.

View these entries in **External sessions → Local agents**. Expand an entry to see children when the provider reports their parent relationship. External observations become stale after one minute without new evidence.

External sessions are observation-only. Continue or cancel them in the original provider application. An unknown or stale session is not evidence that its work is complete.

## Usage and cost

Crewfloor records the token counts each provider reports at the end of a run (Claude) or as it goes (Codex), per model, and prices them with a local price book. It starts from the prices that ship with Crewfloor (`apps/api/price-book.json`), and the prices of the models you use are then kept up to date.

**Settings → Models** lists **My models**: the models your agents and subagents use, the ones you picked, and models a run used without anyone choosing them, marked **Added by a run**. Each line shows the price for input and output, where it comes from, when it was last checked and which agents use the model.

- **Add model** searches the models of every provider you have connected. **Remove** hides a model from the lists; past costs stay. A model an agent uses cannot be removed.
- Once a day, and when you select **Sync now**, the runner downloads the public price list of [models.dev](https://models.dev) and updates the Anthropic and OpenAI models in your list. Nothing about your workspace is sent. Turn **Update prices daily** off to stop this.
- A price that becomes 0, at least doubles or at least halves waits for you: choose **Use new price** or **Keep old price**. Runs use the old price until then, because budgets stop runs based on it.
- **Set price** enters a price by hand. Updates never replace it, until you select **Use automatic price**.
- OpenRouter reports what it charged for each run, so its models need no price; the list shows OpenRouter's own.
- If models.dev cannot be reached, the current prices stay and the page says when the last check worked.

**Price history** below lists every price, newest first per model, and marks the one in force now as **current**. **Add price** takes a model id, the five USD per million token rates (cache writes have a 5-minute and a 1-hour rate), an optional start time (empty means now; past times are rejected) and an optional source URL. Prices are never edited or deleted: a change is a new row, and it applies only to runs created after it starts. A price that ships with a new version never replaces one you added.

- **Cost is fixed when recorded.** A run is priced with the prices valid when it was created; later price changes do not change past runs.
- **API or estimated.** Runs on an Anthropic or OpenRouter API-key connection are marked `api`. Runs on a local sign-in, or without an agent, are marked `estimated`: your subscription, not this number, is what you pay.
- **Today's spend** in the top bar is today's column of the Usage chart. `~` before it means some usage has no cost; hover to see what is missing.
- **Unknown is not zero.** A run with no reported usage (for example a cancelled Claude run) shows usage as unknown. A model without a price keeps its token counts and is counted as unpriced instead of costing 0. Codex subagent threads do not report their model, so they are unpriced.
- **Approximate for long prompts.** The price book holds one input rate per model, so prompts above a provider's long-context threshold (Haiku 5.5 over 100,000 tokens, OpenAI models over 272K input tokens) are undercounted. Claude's 1-hour cache writes are priced at the 1-hour rate. For Claude runs, the provider's own estimate is kept next to the computed cost for comparison.

Read totals with `GET /api/v1/usage?groupBy=agent|model|runtime|day&from=YYYY-MM-DD&to=YYYY-MM-DD&tz=Europe/Istanbul` (defaults: by day, the last 30 days, UTC; at most 366 days). A run's own summary is in `usage` on `GET /api/v1/runs/<id>`.

To check how well each agent works, read `GET /api/v1/metrics/agents?from=YYYY-MM-DD&to=YYYY-MM-DD` (default: the last 30 days). It gives runs and success rate, review pass rate, QA returns, merged tasks, cost per merged task and median time to done, each with the run ids it came from. An empty value (`null`) means there is no data yet, not zero. Review numbers start with runs reviewed after this version; older runs count as no data.

## See usage

**Budget → Usage** charts what your agents spent and used. The switch sets the period of the numbers: **Daily** is today, **Weekly** this week (from Monday) and **Monthly** this month, all in Europe/Berlin time and up to now. The chart shows that period next to the ones before it: 30 days, 12 weeks or 12 months, with their total under its title.

- The four figures compare the period with the one before it, up to the same point: today until 14:00 with yesterday until 14:00.
- **Cost / Tokens** and **Agent / Model / Runtime** change the chart. The six largest groups have a colour and the rest are **Other**. Point at a column, or focus the chart and use the arrow keys, to read every value.
- **Agents** lists spend, share, tokens used, runs and cost per run, and how much of the agent's monthly budget is used.
- **Where the tokens go** splits tokens into input, output, cache writes and cache reads. Cache reads are often most of the tokens and cost the least.

Lines under the chart say what is estimated, which runs have unknown usage (they are never counted as $0) and which tokens have no price. The same numbers are at `GET /api/v1/usage/series?by=agent|model|runtime&bucket=day|week|month`; add `&count=1` for the running day, week or month alone.

To check it, compare **Spend** with the **Agents** table and with the chart's last column: all three are the same cost for every period.

## Set budgets

**Budget → Budgets** shows this month's spend and one line per budget.

- **Spend this month** adds up the recorded cost of runs created since 00:00 on the 1st (Europe/Berlin), next to last month. A workspace monthly budget is drawn as the **Limit** line.
- Each line shows what the budget covers, its reset date, a bar of spent (solid) and held (faded) with a mark at the warning threshold, "$spent / $limit" and the percent used, held money included. Scope and period show when they are not agent and month. The budget closest to its limit is first. The bar is teal while fine, amber past the threshold and red when blocked.
- A budget counts only runs that started after it was added. When earlier runs in the same period cost something, the line says how much.
- **Default per-run cap**, under the list, is what a run reserves when its agent sets no per-run cap.

**Add budget** takes a scope (agent, department, project or workspace), a target for all but the workspace, a period (day, week or month; periods start at midnight Europe/Berlin, weeks on Monday), a limit in USD and a warning percentage. A target has at most one budget per period. **Edit** changes only the limit and the warning; delete and add a budget again to change its scope or period. **Delete** asks first and is refused while a running run holds part of the budget. An agent's monthly budget is the same row as the one in the agent editor.

Each run reserves its cap against every budget that applies when it starts. **Held** is that reserved cap; when the run finishes it becomes the recorded cost. A finished run with **unknown usage** keeps its cap held, so the row shows "N runs with unknown usage". Local sign-in runs count at estimated cost; your subscription is what you pay.

When a run does not fit, it stays queued and the bell gets a red **budget** card with the amounts at that moment: committed + this run's cap > limit. **Allow this run** lets it start once past the limit. **Wait** keeps it queued; it starts by itself when the period resets or you raise the limit (**Raise the limit** opens Budget). The run's page shows "Waiting on a budget". A run stopped because it reached its own cap shows "Stopped: budget cap reached".

## Measure agent quality

Crewfloor counts how well each agent does from its finished runs. Nothing is graded by a model.

- **Agent panel → Quality · last 30 days:** a small bar chart of runs per day (teal finished, red failed or interrupted) and four numbers: **success rate**, **review pass rate**, **merged tasks** and **cost per merged task**.
- **Budget → Quality:** the same for all agents together. Choose **Daily**, **Weekly** or **Monthly** for the numbers of today, this week or this month; the chart shows completed, failed and interrupted runs over the last 30 days, 12 weeks or 12 months. The table below compares agents in the chosen period: click a column header to sort by it and again to reverse, and click an agent for QA returns, reverted merges and interrupted runs. Agents without data always sort to the bottom.

Click any number to list the runs it came from, and click a run to open it. Lists show the newest 50 runs at most and say so when they stop there. "no data" means there was nothing to count (for example, no review judged the agent's work), which is not the same as 0.

To check a number, open its runs. Success rate counts completed runs out of completed, failed and interrupted ones (cancelled runs are left out). Cost per merged task shows "no data" when any run behind it has no recorded price. Days follow Europe/Berlin. Reverted merges still count.

## Import GitHub issues

Crewfloor can import the issues of one GitHub repository as tasks and keep them in step.

1. Create a [fine-grained personal access token](https://github.com/settings/personal-access-tokens) for the repository with **Issues: Read and write** (add **Contents** and **Pull requests: Read and write** if agents should push and open pull requests, see [Let agents push and open pull requests](#let-agents-push-and-open-pull-requests)). Add `GITHUB_TOKEN=<token>` to the host `.env` and restart the runner (`pnpm runner`).
2. In **Settings → Connections**, add a connection of kind **GitHub token (Issues read/write)** with the environment variable name `GITHUB_TOKEN`.
3. In **Settings → Trackers**, select **Add tracker**. The wizard has five steps:
   - **Connection**: the tracker, a name, the connection from step 2 and how often to sync (every 5 minutes unless changed, 1 to 1440).
   - **Source**: the repository, team, project or database, picked from what the token can see.
   - **Filters**: what to import.
   - **Status mapping**: what the tracker's statuses or labels mean on the board.
   - **Preview**: the first 20 matching items, read with the same settings that **Save** stores. Nothing is imported yet.

For GitHub, pick the repository, then under **Issues to import** one of: issues with any of the labels you pick, issues with all of them, or **Every open issue**. A milestone narrows each of these, and can stand in for the labels. On a public repository anyone can open an issue, so **Every open issue** turns a stranger's issue into a task too.

**Status mapping** for GitHub uses [GitHub's own issue status](https://docs.github.com/en/issues/tracking-your-work-with-issues/learning-about-issues/about-issue-statuses) where the repository shows one (GitHub has it in public preview):

- **In progress** and **In review** on GitHub are **In progress** and **Review** here, both ways. Backlog and Todo are **New**; a task moved back to **New** becomes Todo.
- **Done** closes the issue, and a closed issue is done.
- GitHub has no **Blocked** status, so a label stands for it.
- GitHub moves the status by itself too, for example to In review when a pull request is linked. The task follows at the next sync.

Without GitHub's issue status, labels stand for **In progress** and **Review** as well. They are pre-filled with the repository's own labels where it has fitting ones; otherwise a name marked **(new label)** is suggested, and GitHub adds that label the first time a task gets the status. You can also pick a label where GitHub has a status: then only the label counts for it. **Check it works:** move an imported task to **In progress**, press **Sync now**, and the issue on GitHub shows it.

The lists and the preview come from the runner, so it must be online; otherwise the wizard says so and offers **Try again**. **Edit** on a saved source opens the same wizard, and **Save** is available on every step. A changed filter or mapping starts a fresh import; tasks imported earlier stay.

**Sync now** (on a source in **Settings → Trackers**, or above the comments in an imported task's drawer) starts a sync without waiting for the interval. If one is already running, another follows it, so the two never overlap. It needs the runner online. **Check it works:** change an issue in the tracker, press **Sync now**, and the task shows the change within a few seconds; the source row shows **Syncing…** and then **Synced just now**, or the error in red. The "every 5 minutes" in the sections below is the default interval.

The next sync (within about a minute while the runner is online, then every 5 minutes) imports the open issues that match; pull requests are skipped. Closing an issue marks its task done; changing its GitHub status or status label moves it. Moving a task on the board closes or reopens the issue and changes the status or swaps the status labels; the filter labels stay. Only a person can reopen one: when an issue was closed in the tracker, an older status from a run or workflow does not reopen it, and the task becomes done (#218, every tracker). When a run on such a task finishes or fails, Crewfloor posts one comment with the run's final answer, the error, and the pull request link when the run opened one in that repository. Linear, Jira, Asana and Notion tasks get the same comment. There Crewfloor counts a pull request only in the repository your project's Git `origin` points to on GitHub; Linear and Jira also show it as a link on the issue. A completed run moves the task to **Review**, which reaches the tracker when a Review label, state, status or section is mapped. **Check it works:** run a task whose agent opens a pull request, then press **Sync now** and open the issue.

If the tracker refuses a change (status, comment, link, or a title, description or label edit) five times, Crewfloor stops trying. The source row in **Settings → Trackers** then shows how many were not sent and the latest error, and the task's drawer lists each one under **Not sent to the tracker**. Fix the cause (for example the token's permissions), then press **Retry** in either place: the changes get five new attempts and a sync starts. A retried status is the one named in the list, even if the issue has moved since. **Check it works:** give a source a read-only token, move a task, press **Sync now** five times, restore the token and press **Retry**.

**Archive** on a source in **Settings → Trackers** stops its sync, its webhook deliveries and status write-back, and hides it behind **Show archived**; the tasks it imported stay on the board. **Restore** brings it back and syncs at once to catch up. **Delete** removes a tracker for good, but only one that imported no tasks and that no workflow trigger or batch uses; otherwise archive it.

**Check it works:** **Settings → Trackers** shows each source's last sync and, in red, the last error (for example a rejected token, a missing repository or a rate limit).

### Import single items

**Tasks → More actions → Import tasks** brings in items one by one, from any tracker:

- **Paste a link:** an issue or page URL, or a key such as `ENG-123`. Crewfloor finds the tracker that holds it. Pasting the same link again changes nothing.
- **Search:** pick a tracker, search its repository, project or database (the filters are not applied; Asana matches titles only), tick up to 100 results and press **Import**. **Load more** shows the next page.

Imported items stay in sync. A tracker set to **Only items I pick** (the **Import** field on the first step of the tracker wizard) syncs nothing else; a GitHub tracker then needs no label or milestone. A tracker set to **Everything that matches the filters** keeps its picked items up to date on top of the filter.

From a terminal, `pnpm tasks import <link or key>` does the same as pasting a link. It asks for your Crewfloor username and password each time and stores neither. It talks to `API_URL` from `.env`.

A tracker holds at most 200 picked items, and a pick cannot be removed yet. Both searching and pasting need the runner online. **Check it works:** paste an issue link and press **Sync now**; that issue appears under **Tasks**.

## Import Linear issues

Crewfloor can import the issues of one Linear project in one team as tasks and keep them in step.

**With OAuth (#9):** instead of a personal key you can connect your own Linear OAuth app. Status changes and comments then show as the app, not as you, and the runner renews the sign-in by itself.

- In Linear, **Settings → API → OAuth applications**, create an application with the callback URL `<WEB_ORIGIN>/api/v1/oauth/callback/linear` (locally `http://127.0.0.1:4311/api/v1/oauth/callback/linear`; it must match the address you open Crewfloor at).
- Put its client ID and secret in the host `.env` as `LINEAR_OAUTH_CLIENT_ID` and `LINEAR_OAUTH_CLIENT_SECRET`, and restart the runner.
- In **Settings → Connections**, click **Connect with Linear** and approve. You come back to Crewfloor, and the new connection shows your workspace's name; **Test** shows the app. Continue with the task source below.
- **Reconnect** on the connection signs in again (for example when it was revoked in Linear); **Remove** also ends the authorization at Linear.

**With a personal API key:**

1. In Linear's account settings, create a personal API key. Add `LINEAR_API_KEY=<key>` to the host `.env` and restart the runner (`pnpm runner`).
2. In **Settings → Connections**, add a connection of kind **Linear API key (issues read/write)** with the environment variable name `LINEAR_API_KEY`.
3. In **Settings → Trackers**, select **Add tracker** ([the five steps](#import-github-issues)). Pick the team and project, optionally labels (an issue needs all of them), and the states for **In progress**, **Review** and **Blocked**. A new source pre-fills them from the team's started states.

The next sync imports the project's open issues (not completed, canceled or duplicate). Under **Filters**, **Leave out issues with any of these labels** (for example `on-hold`, `wontfix`) and **Leave out issues in these states** (for example Backlog) keep issues from being imported and out of the pick list; an issue already imported keeps updating, its status included, after it matches one. Imported tasks show the issue id (for example `ALP-93`) on the card and its labels in the drawer. Completed and canceled issues mark their task done; an issue in a state picked in the mapping gets that status, and any other started state (for example a custom "In Testing") shows as in progress. Pick a state for **In progress** too: then only that state starts a workflow whose trigger is in progress, and the others just show on the board (#219; the same goes for Jira statuses missing from its mapping). Without a choice, every started state starts it. Moving a task on the board moves the issue: done goes to the team's first completed state, a named status to its state, and the rest to the first started or unstarted state. Pick a state for **Review** and **Blocked**: Linear has no state type for them, so without one the next sync turns them back into in progress. When a run on such a task finishes or fails, Crewfloor posts one comment with the run's final answer and the error.

**Check it works:** **Settings → Trackers** shows the last sync and, in red, a rejected key, a rate limit, or an unknown team or project.

## Import Jira issues

Crewfloor can import the issues of one Jira Cloud project as tasks and keep them in step.

**With OAuth (#9):** connect your own Atlassian app instead of pasting a token. Crewfloor then acts as the person who signs in, and the runner renews the sign-in by itself.

- At developer.atlassian.com, create an **OAuth 2.0 integration**. Under **Permissions**, add the **Jira API** with the scopes `read:jira-work`, `write:jira-work` and `read:jira-user`. Under **Authorization**, set the callback URL `<WEB_ORIGIN>/api/v1/oauth/callback/jira`. Atlassian may refuse an address without `https`; use an API token then.
- Put its client ID and secret in the host `.env` as `JIRA_OAUTH_CLIENT_ID` and `JIRA_OAUTH_CLIENT_SECRET`, and restart the runner.
- In **Settings → Connections**, click **Connect with Jira**, pick your site and approve. The connection is named after the site. Then add the tracker (step 3 below); it asks for no account email.
- To end the access, remove the connection here and also remove the app under **Connected apps** in your Atlassian account: Atlassian has no way for Crewfloor to do that. A sign-in unused for 90 days expires; **Reconnect** then.

**With an API token:**

1. At id.atlassian.com → **Security → API tokens**, create an API token for the account Crewfloor should act as. Add `JIRA_API_TOKEN=<token>` to the host `.env` and restart the runner (`pnpm runner`).
2. In **Settings → Connections**, add a connection of kind **Jira API token (issues read/write)** with the environment variable name `JIRA_API_TOKEN`.
3. In **Settings → Trackers**, select **Add tracker** ([the five steps](#import-github-issues)) and choose Jira:
   - **Jira site**: `acme.atlassian.net` (only `*.atlassian.net` sites are accepted, because the runner sends the token there).
   - **Account email**: the Atlassian account the token belongs to.
   - **Project**: picked from the list.
   - **Labels** (optional, comma-separated) and **Statuses** (optional): an issue needs every label; with statuses, only issues in one of them are imported.
   - **Status mapping** (optional): each Jira status starts at its category default (To Do → new, In Progress → in progress, Done → done); change the ones that mean something else, such as **In Review** to **Review**.

The next sync (within about a minute while the runner is online, then every 5 minutes) imports the project's open issues (not in a Done category). Later syncs pick up every change since the last one, including closed issues. Moving a task on the board moves the issue through a workflow transition: to a status mapped to the new task status, otherwise to the first status of the matching category; a task moved to review or blocked without a mapped status stays where it is in Jira. When a run on such a task finishes or fails, Crewfloor posts one comment with the run's final answer and the error, formatted for Jira.

**Check it works:** **Settings → Trackers** shows each source's last sync (**Synced 2m ago**) and, in red, the last error: a rejected email or token, a missing permission, an unknown project (`Jira 400 for search: The value 'X' does not exist…`), a transition that needs a field, or a rate limit with the time to retry. The imported issues appear on the **Tasks** board. To test the token on its own: `curl -s -u "you@example.com:$JIRA_API_TOKEN" https://acme.atlassian.net/rest/api/3/myself`.

Editing a source's site, project, labels, statuses or mapping starts a fresh import; tasks imported earlier stay.

## Import Asana tasks

Crewfloor can import the tasks of one Asana project and keep them in step.

**With OAuth (#9):** connect your own Asana app instead of pasting a token. Crewfloor then acts as the person who signs in, and the runner renews the sign-in by itself.

- In Asana's developer console, create an app. Under **OAuth**, add the redirect URL `<WEB_ORIGIN>/api/v1/oauth/callback/asana` and allow these scopes: `tasks:read`, `tasks:write`, `stories:read`, `stories:write`, `projects:read`, `tags:read`, `tags:write`, `workspaces:read`, `workspaces.typeahead:read`, `users:read`. Under **Manage distribution**, make the app available to your workspace. Asana may refuse a callback address without `https`, such as a local one; use a personal access token then.
- Put its client ID and secret in the host `.env` as `ASANA_OAUTH_CLIENT_ID` and `ASANA_OAUTH_CLIENT_SECRET`, and restart the runner.
- In **Settings → Connections**, click **Connect with Asana** and approve. Then add the tracker (step 3 below). **Reconnect** and **Remove** work as for [Linear](#import-linear-issues).

**With a personal access token:**

1. In Asana → **Settings → Apps → Developer apps** (developer console), create a personal access token for the account Crewfloor should act as. Add `ASANA_ACCESS_TOKEN=<token>` to the host `.env` and restart the runner (`pnpm runner`).
2. In **Settings → Connections**, add a connection of kind **Asana personal access token (tasks read/write)** with the environment variable name `ASANA_ACCESS_TOKEN`.
3. In **Settings → Trackers**, select **Add tracker** ([the five steps](#import-github-issues)) and choose Asana:
   - **Project**: picked from the list.
   - **Section** and **Tag** (optional): only tasks in that section and/or with that tag are imported. A task moved out of the section stops syncing.
   - **Status mapping** (optional): a status per section. A completed task is always done; a task in an unmapped section is new.

The next sync imports the project's incomplete tasks; later syncs pick up every change since the last one, including completed tasks. Moving a task on the board moves the Asana task to the section mapped to the new status and marks it complete or incomplete for done and reopen; with no mapped section, the section stays as it is. When a run on such a task finishes or fails, Crewfloor posts one plain-text comment ending in a short `Crewfloor ref …` line, which keeps it from posting twice.

**Check it works:** **Settings → Trackers** shows each source's last sync and, in red, the last error: a rejected token, a missing permission, an unknown project (`Asana 400 for list tasks: project: Not a recognized ID…`), a missing section, or a rate limit with the time to retry. To test the token on its own: `curl -s -H "Authorization: Bearer $ASANA_ACCESS_TOKEN" https://app.asana.com/api/1.0/users/me`.

Editing a source's project, section, tag or mapping starts a fresh import; tasks imported earlier stay.

## Import Notion pages

Crewfloor can import the pages of one Notion database and keep them in step.

**With OAuth (#9):** connect your own public Notion integration instead of pasting a token.

- In [Notion's developer portal](https://app.notion.com/developers/connections), select **New connection**: authentication method **OAuth**, installable in **Any workspace**, redirect URI `<WEB_ORIGIN>/api/v1/oauth/callback/notion`. On its **Configuration** tab, allow reading and updating content and reading and inserting comments. Notion may refuse a callback address without `https`; use an internal integration token then.
- Put its client ID and secret in the host `.env` as `NOTION_OAUTH_CLIENT_ID` and `NOTION_OAUTH_CLIENT_SECRET`, and restart the runner.
- In **Settings → Connections**, click **Connect with Notion** and pick the pages to share; include the database you want to import. Then add the tracker (step 4 below). To share another database later, use **Reconnect** or the database's **••• → Connections**.

**With an internal integration token:**

1. In Notion → **Settings → Connections → Develop or manage integrations**, create an internal integration with the read, update and comment capabilities. Add `NOTION_API_TOKEN=<token>` to the host `.env` and restart the runner (`pnpm runner`).
2. Open the database, then **••• → Connections** and add your integration. Without this Notion answers 404.
3. In **Settings → Connections**, add a connection of kind **Notion integration token (pages read/update/comment)** with the environment variable name `NOTION_API_TOKEN`.
4. In **Settings → Trackers**, select **Add tracker** ([the five steps](#import-github-issues)) and choose Notion:
   - **Database**: picked from the databases shared with the integration.
   - **Status property**: a Status or Select property (default `Status`).
   - **Filter property** and **Filter value** (optional): only pages whose Select, Status or Multi-select property has that option are imported.
   - **Status mapping** (optional): a status per option of the status property. A page with an unmapped option is new.

The next sync imports every page of the database; later syncs pick up pages edited since the last one. The task brief is the page text (headings, paragraphs, lists, to-dos, quotes and code; images and nested blocks are left out). Moving a task on the board sets the first Notion option mapped to the new status; with no mapped option, the page stays as it is. When a run on such a task finishes or fails, Crewfloor adds one plain-text comment to the page ending in a short `Crewfloor ref …` line, which keeps it from posting twice. The page itself is never rewritten.

**Check it works:** **Settings → Trackers** shows each source's last sync and, in red, the last error: a rejected token, a database not shared with the integration, a missing capability, an unknown property, or a rate limit with the time to retry. To test the token on its own: `curl -s -H "Authorization: Bearer $NOTION_API_TOKEN" -H "Notion-Version: 2022-06-28" https://api.notion.com/v1/users/me`.

Editing a source's database, property, filter or mapping starts a fresh import; pages imported earlier stay.

## Get tracker changes in seconds

On a hosted control plane (`CREWFLOOR_HOSTED=true`, see [DEPLOYMENT.md](DEPLOYMENT.md)) a tracker can tell Crewfloor about a change instead of waiting for the next sync. Each source row in **Settings → Trackers** then shows its webhook URL with a **Copy** button, whether a signing secret is set and when, and the last delivery's time and status (**ok**, **bad signature**, **stale**, **no signing secret set**). Locally the row says that webhooks need a hosted control plane, and the tracker is polled as before. The control plane also needs `CREWFLOOR_SECRET_KEY`; without it **Set secret** answers `Set CREWFLOOR_SECRET_KEY`.

A delivery only names the items that changed. Crewfloor then re-reads those items and their comments from the tracker with the source's token, and only items it already imported: new items still come in through the filter on the next sync. While deliveries keep arriving (one in the last 24 hours), the regular sync slows to every 30 minutes as a backstop.

The secret is entered with **Set secret** on the source row. It is sealed on the control plane and never shown again; **Clear secret** in the same dialog removes it. Set it the same in the tracker and in Crewfloor:

- **GitHub:** in the repository, **Settings → Webhooks → Add webhook**. **Payload URL**: the webhook URL; **Content type**: `application/json`; **Secret**: a long random string (`openssl rand -hex 32`); events: **Issues** and **Issue comments**. Set the same string with **Set secret**. GitHub's first delivery is a ping, which shows as **ok**.
- **Linear:** **Settings → API → Webhooks → New webhook** (workspace admin). Paste the webhook URL, pick the team and the **Issues** and **Comments** data types, and save. Copy the **signing secret** from the webhook's page into **Set secret**.
- **Jira:** a Jira admin opens **Settings → System → WebHooks → Create a WebHook**. Paste the webhook URL, press **Generate secret** (or enter one), optionally narrow it with JQL such as `project = ENG`, and tick the issue **created**, **updated** and comment **created**, **updated** events. Set the same secret in Crewfloor.
- **Asana:** Asana has no screen for webhooks, so create one from a terminal with the source's token (project gid as in the tracker wizard):

  ```sh
  curl -s -X POST https://app.asana.com/api/1.0/webhooks \
    -H "Authorization: Bearer $ASANA_ACCESS_TOKEN" -H "Content-Type: application/json" \
    -d '{"data":{"resource":"<project gid>","target":"<webhook URL>"}}'
  ```

  Asana checks the URL first (Crewfloor answers it) and replies `201` with an `X-Hook-Secret` value in the body. Set that value with **Set secret**. Asana also sends a heartbeat about every 8 hours, which keeps the row **ok**.

- **Notion:** in the integration's settings (the one from [Import Notion pages](#import-notion-pages)), open **Webhooks → Create a subscription**, paste the webhook URL and pick the page and comment events. Notion sends a verification token to Crewfloor: open **Set secret** on the source row (reload **Settings → Trackers** if the dialog was already open), copy the **Notion verification token**, and paste it into Notion's **Verify** dialog. Then set the same token as the secret and press **Set secret**. The token never becomes the secret on its own; a new one replaces the old one each time Notion resends it.

**Check it works:** change an item that Crewfloor already imported. Within seconds the source row shows **Last delivery Just now: ok** and the task shows the change after the next sync starts (usually within a few seconds while the runner is online). **bad signature** means the secret differs between the tracker and Crewfloor: set it again in both. **no signing secret set** means **Set secret** was not done yet. **stale** (Linear only) means the delivery was more than 60 seconds old, usually a wrong server clock. On GitHub, the webhook's **Recent Deliveries** tab shows the same delivery with `401` on refusal and `200` on success, and can redeliver it.

## See tracker comments

A local task has its own **Comments** too (#94): what you or an agent writes there stays in Crewfloor. Comments on an imported issue, task or page appear in the task's drawer under **Comments** (open the task on the **Tasks** board). To reply, write in **Add a comment** below the thread and press **Comment**. It shows as **waiting for the next sync** (up to about 5 minutes with the runner online), then is posted to the tracker under the account of the source's token. If the tracker refuses it five times, it shows **not sent** with the reason; write it again once the cause is fixed. To check it, comment on an imported task and look at the item in the tracker after the next sync. Every sync reads the newest 100 comments of each item that changed and of every task in **In progress** or **Review**, so a new, edited or deleted comment shows within one sync (about 5 minutes) for those tasks. On a task in **New** or **Blocked**, a comment shows when the tracker also marks the item as updated. Comments Crewfloor posted itself (run results, agent comments) are marked **Crewfloor** and never shown twice. When an agent runs on the task, `read_task` gives it the newest 20 comments as quoted text that it is told not to follow as instructions. If a thread cannot be read, the comments already shown stay and **Settings → Trackers** shows the error.

## Get notified outside the app

An agent that waits for an approval waits until someone looks. **Settings → Notifications** tells you when you are elsewhere (#179).

- **This browser:** Turn on the switch and allow notifications. A system notification appears while Crewfloor is open in a tab, also in the background; selecting it opens the run and **Approvals**. The choice is saved in this browser, and with several tabs open one of them notifies. The browser may slow a hidden tab down, so a notification can take up to a minute there. It needs `https://` or localhost.
- **Webhooks** (owner and admins): **Add webhook**, then pick a format.
  - **Slack:** the address of an [incoming webhook](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/).
  - **ntfy (phone):** `https://ntfy.sh/<topic>` or your own ntfy server. For a protected topic add ntfy's `?auth=` parameter. On ntfy.sh anyone who knows the topic can read it.
  - **JSON:** a `POST` with `title`, `text`, `url` and `items` (`event`, `id`, `title`, `agent`, `task`, `url`, `at`).
- **What you hear about, per channel:** **Needs you** (approvals, questions, a stopped workflow, a budget limit, a [quiet run](#see-when-a-run-goes-quiet), an offline runner that work waits for) and **Run failed** are on at first; **Workflow finished** and **Run finished** are off. A failed run that already became a workflow card is told once, as the card. A merge step's own run is never told: it ends in a card or moves on.
- **What a message holds:** the event, the agent and the task title, with a link. Never a command, code, a diff or an error text.
- **Not too many:** what happens within a few seconds is one message, and a request answered before that is not sent. Turning a webhook on sends nothing old.
- **When sending fails:** Crewfloor tries three times (after 10 seconds and after a minute) and shows the reason under **Last message**. A message that was cut off by a restart is not repeated, because it may have arrived.
- **Addresses:** stored encrypted with `CREWFLOOR_SECRET_KEY` and never shown again; without that key no webhook can be added. `https://` is required except for private addresses, and a hosted Crewfloor refuses private ones. Redirects are not followed.
- **Links:** they use Crewfloor's own address (`WEB_ORIGIN`). On a local install that is `http://127.0.0.1:4311`, which opens on that computer but not on a phone.
- **Check it works:** select **Send test**.

## See when a run goes quiet

A run that hangs still says **Running**. When a running agent shows no activity for 20 minutes, Crewfloor marks its run (#189).

- **Where you see it:** **No activity for 25 min** on the run page, in **Runs** and on the agent in the office. The run page also names the last thing the run did, such as the command it started.
- **You are told once:** each silence is one **Needs you** [notification](#get-notified-outside-the-app). The next sign of life clears the mark within a minute, and a later silence tells you again.
- **Nothing is stopped:** a long build looks the same as a hang. Select **Cancel run** if you want it to end.
- **What does not count:** a run that waits for your answer or for a usage limit, and time in which the computer slept or the runner was offline.
- **Work that waits for an offline runner:** when queued runs have waited that long because their runner is offline, you get one notification for the outage, not one per run.
- **Change it:** **Settings → Policies → Warn about quiet runs after**, from 5 to 240 minutes, or **Turn off**.
- **Check it works:** set it to 5 minutes and ask an agent to run `sleep 600`. After 5 to 6 minutes the run page shows **No activity for 5 min**.

## Hear your agents

Crewfloor can speak short updates aloud, so you can follow the office without watching it. Voice is off until you turn it on.

- **Turn it on:** Select the microphone button in the top bar, or **Turn voice on** in **Settings → Voice**. The choice is saved in this browser.
- **What you hear:** "Sage is waiting for your approval.", hand-offs ("Sage handed off to Ada."), finished and failed runs, budget stops and merged pull requests. Only events that happen after the page opens are spoken.
- **Several tabs:** Only one open Crewfloor tab in a browser speaks, so each update is said once. Close that tab and another open tab takes over.
- **How it sounds:** Each agent's **Voice** (Calm, Energetic or Formal, in the agent editor) sets the speed, pitch and, when your system has it, a matching system voice. Agents set to **Silent** are never spoken.
- **Not too chatty:** Each agent speaks at most once every 10 seconds. Approval requests are always spoken.
- **Check it works:** In **Settings → Voice**, select **Test voice**. If you hear nothing, check your system volume and that your browser may play sound for this page.

Speech uses your browser's built-in voices; nothing is sent to a speech service.

## Settings and everyday maintenance

- **Lock workspace:** In **Settings → This workspace**, select this to sign out of the browser. It does not stop services or active runs.
- **Default permissions:** In **Settings → Policies**, pick a runtime, set its permissions and select **Save defaults**. New agents (from a template or after switching runtime in the editor) start with them; existing agents keep theirs. **Reset to built-in** restores Crewfloor's defaults.
- **Parallel runs:** Under **Policies**, enter 1–16 and select **Save parallel runs**. The default is 2 active runs across all agents. Each agent also has **Max parallel runs** (1–8, default 1) in its editor under **Runtime and model**; a run for an agent at its limit waits as agent busy while runs of other agents start.
- **Warn about quiet runs after:** Under **Policies**, enter 5–240 minutes and select **Save minutes**, or **Turn off**. The default is 20. See [quiet runs](#see-when-a-run-goes-quiet).
- **Retention:** Under **Policies**, enter 7–3650 days and select **Save retention**. The default is 30 days. Retention cleans old terminal-run events, the screenshots of those runs and external observations; it does not automatically remove worktrees or provider history.
- **Backup from Settings:** In **Settings → Backup & restore**, select **Back up now** (the host runner must be connected). The host runner writes the same file `pnpm backup` writes, in the `backups/` folder; it appears in the panel within a few seconds.
- **Restore from Settings:** Works only on the Docker stack (`pnpm start:local`), with no unfinished runs. Pick a file from `backups/` (drop a `pnpm backup` file there to restore it), type `RESTORE` and select **Restore…**. The api, worker and web services restart; Crewfloor reloads in about a minute. Schedules are paused and unfinished runs are marked interrupted. A failed restore leaves the database unchanged and shows the error in the panel. If the host runner stops mid-restore, only the database is left running: run `pnpm start:local`.
- **Backup:** From the application folder, run `pnpm backup`. The command reports the SQL backup location. Back up `.local/runner` (journals) and `~/.crewfloor/worktrees` (run worktrees) separately while stopped. Keep a private backup of `.env` as well, and of `~/.crewfloor/runner-key` (or `CREWFLOOR_RUNNER_KEY`): pasted keys can only be read with it. If it is lost or replaced, every pasted-key connection shows **re-enter key** until you paste its key again. See the [backup and restore procedure](OPERATIONS.md#recovery-and-backups) before restoring data.

Managed execution for Cursor and DeepSeek remains planned. Cursor local observation is available through hooks. Remote access is not supported in this release; see [Members and roles](#members-and-roles) for more people on one Crewfloor.

## Members and roles

The account created at first setup is the workspace's **owner**. More people can join with their own username and password; each has one role:

| Role       | Can                                                                                                                              |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **viewer** | see the office, tasks, runs and settings (not members or the audit log); change their own password and sessions                  |
| **member** | also create and edit tasks, start and cancel runs, decide approvals, chat, use the CEO and their own API tokens                  |
| **admin**  | also configure agents, connections, MCP servers, skills, projects, schedules, budgets, trackers and policies; read the audit log |
| **owner**  | also manage members and invites, back up and restore                                                                             |

The server checks the role on every request. A button the role may not use still shows, and selecting it shows **Your role (…) cannot do this**.

- **Invite someone:** In **Settings → Members**, select **Invite member**, pick the role (viewer, member or admin) and select **Create link**. Copy the link and send it yourself; Crewfloor sends no email and shows the link only once. It works once and expires after 7 days. **Open invites** lists unused links; **Revoke** ends one.
- **Join:** Open the link, choose a username and a password (at least 12 characters) and select **Join workspace**. You land signed in with the invited role.
- **Change a role:** Pick a new role in the member's row. Make someone else owner first if you want to step down: the last owner cannot be demoted or removed.
- **Remove a member:** **Remove** deletes the member's account, signs out every browser of it and deletes its API tokens. You cannot remove yourself.
- **Audit log:** Admins and owners see **Settings → Audit log**: every successful change a member made (who, when, the request and its status), newest first; **Load older** pages back. Request contents are never stored. Changes made by the host runner and by API tokens through `/mcp` are not listed here (MCP calls show in Activity).
- **Your role:** **Settings → Account** shows your username and role.

## Run agents on other machines

A **runner** is the process that works in your project folders and starts the providers. **This machine** is the runner from `.env` (`RUNNER_TOKEN`); it is the default. You can add runners on other machines, each with its own token. Admins and owners add, change, revoke and delete runners.

- **Add a runner:** In **Settings → Runners**, select **Add runner** and enter a name. Copy the command and run it on the other machine. The dialog says when the runner is online. Crewfloor needs an `https://` address that the machine can reach; on a Crewfloor that only this computer can open, the dialog says so.
- **What the command does:** It carries a code that works once, for 15 minutes, and trades it for the runner's token. It downloads the runner from your Crewfloor, so both have the same version, starts it, and starts it again after every restart.
  - **Linux** (with systemd, needs `sudo`): the runner gets a user of its own, `crewfloor`, so agents cannot reach your files, `sudo` or Docker. With **Use my own user** it runs as you, with the programs and sign-ins you have, and agents can do what you can.
  - **macOS** (without `sudo`): it runs as you and starts when you sign in.
  - Programs that are there are used and never replaced. When the runner's user has no Node 22.12 or newer, it gets a private copy. At the end the command lists which tools (Git, GitHub, Claude Code, Codex and those of extensions) are ready and how to add the others.
  - Its files are in `~/.crewfloor/remote` of its user; `app/.env` there holds its settings, such as `PROJECT_ROOTS` and API keys. The log is `journalctl -u crewfloor-runner` on Linux and `~/.crewfloor/remote/runner.log` on a Mac.
- **Set up again:** Lost the token, moved to a new machine, or want to repair the runner? Open its menu and choose **New setup command** (an offline runner shows **Set up again**). Projects and the default stay. The old token works until the new command has run. The command does not run while the runner has a run in progress.
- **Updates:** A runner that was set up with the command updates itself after you update Crewfloor. It waits until it has nothing to do, restarts, and is back within about a minute; new runs wait for it. If an update fails, it works on with the version it has and tries again after an hour; its log says why. A runner that was set up by hand does not update itself.
- **Rename:** **Edit** in its menu.
- **Your own Claude or ChatGPT plan (on a domain):** **Edit** also switches the machine's Claude Code and Codex sign-ins on, for the runs you start ([details](DEPLOYMENT.md#your-own-claude-or-chatgpt-plan)). The **CLI sign-ins** column shows whose they are.
- **Set up by hand:** For another system, open **Set up by hand with a token** when you add the runner. The token is shown only then. From a Crewfloor checkout, run the command with your address and project folders filled in.
- **Take a runner off a machine:** Linux: `sudo systemctl disable --now crewfloor-runner`, then delete `/etc/systemd/system/crewfloor-runner.service` and `~/.crewfloor/remote` of its user. Mac: `launchctl bootout gui/$(id -u)/com.crewfloor.runner`, then delete `~/Library/LaunchAgents/com.crewfloor.runner.plist` and `~/.crewfloor/remote`.
- **Bind a project:** With more than one runner, **Connect a project** shows a **Runner** select; it starts on the default runner. **Settings → Projects** shows each project's runner.
- **Move a project to another runner:** Open the project's **Settings** and choose another **Runner**. The same folder path must exist on that machine; Crewfloor copies no files. A project with active runs cannot be moved.
- **Make default:** The default runner also does host-level work: tracker sync, connection tests, backups and pasted keys. Pasted keys work only on the runner they were sealed to; other runners use environment-variable connections.
- **Revoke:** Select **Revoke** on the runner's row. Its next request is refused, and every active run of its projects ends **interrupted** and is not retried; the message names how many. Review those worktrees before you retry. The default runner cannot be revoked; make another one the default first.
- **Delete:** Select **Delete** on the runner's row. It leaves the list and its token stops working for good; you do not have to revoke it first. Runs and spend belong to projects, so they stay. A runner that still has projects cannot be deleted; the message names them. Move them to another runner first (restore an archived one to move it). The default runner and **This machine** cannot be deleted.

**Check it works:** run the copied command. When it ends, the runner's row shows **online**, a recent **Last seen** and its providers. Bind a project to it and start a task; the run happens on that machine.

**Crewfloor on a domain:** when the control plane runs hosted (`CREWFLOOR_HOSTED=true`), every run needs an agent, and either an API-key connection or the project runner's own Claude Code or Codex sign-in, which pays only for runs its owner starts ([how to switch it on](DEPLOYMENT.md#your-own-claude-or-chatgpt-plan)). Any other launch is refused with the reason and no run is created. Chat, schedules, workflows, CEO plans and agent assignments refuse the same way; a schedule that is refused is turned off, and its calendar row says why. **Back up now** and **Restore…** answer "Use your database provider's backups": back up the database with your database provider instead.

Known limit: agents run as the same operating system user as the runner. Crewfloor refuses an agent's attempts to read the runner's `.env` or key file directly, but an agent with shell access can still find a way to read the runner's token from that machine ([ADR 0002](adr/0002-runner-token-same-os-user.md), [#124](https://github.com/oguzalp/crewfloor/issues/124)). Run only agents you trust on a runner.

## Check agents for costly settings

`pnpm doctor` ends with an **Agents** section. It lists active agents whose settings use more tokens than they need, with the numbers behind each finding and a suggested fix. It needs the API running and `RUNNER_TOKEN` in `.env`; it never calls a provider.

| Rule                     | Flags when                                                                          | Suggested fix                                |
| ------------------------ | ----------------------------------------------------------------------------------- | -------------------------------------------- |
| `mcp-tool-load`          | more than 40 MCP tools load and tool search is off (Codex and OpenRouter have none) | turn tool search On, or grant fewer tools    |
| `mcp-grant-all`          | all tools of a server with more than 20 tools are granted                           | pick the tools the agent uses                |
| `instructions-long`      | instructions are longer than 8,000 characters (about 2k tokens)                     | move detail into a skill                     |
| `skill-description-long` | a skill the agent loads has a description longer than 300 characters                | shorten it                                   |
| `effort-max-default`     | effort is `xhigh`, `max` or `ultra`                                                 | set `high`                                   |
| `heavy-subagent`         | a Claude subagent with only read tools inherits an Opus or Fable model              | set the subagent's model to `haiku`          |
| `no-run-cap`             | the agent has no run cap and no monthly budget                                      | set one                                      |
| `heavy-plugin-wide`      | a heavy plugin granted to a department loads for more than 5 Claude agents          | grant it per agent                           |
| `claude-md-long`         | a project's `CLAUDE.md` plus its `@` imports is over 300 lines or 20,000 characters | move sections into skills or reference files |

Measured rules look at an agent's last 20 completed runs on its current runtime and stay silent until at least 10 of them have the data:

| Rule                     | Flags when                                                                         | Suggested fix                                             |
| ------------------------ | ---------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `unused-mcp-server`      | no tool of a granted server was called                                             | remove the grant                                          |
| `unused-skill`           | an assigned (not global) skill was never invoked (Claude only)                     | unassign it                                               |
| `context-heavy`          | the median context at the first reply is over 40,000 tokens                        | turn tool search On; trim MCP tools, instructions, skills |
| `cache-misses`           | under 50% of input came from cache across runs with the same configuration         | look for content that differs by run                      |
| `heavy-model-light-work` | an Opus or Fable agent's median run has under 5 tool calls and 2,000 output tokens | set the model to `sonnet`                                 |

Runs older than the event retention period do not count for `unused-mcp-server`, `unused-skill` and `heavy-model-light-work`, because their tool calls are no longer stored. A skill typed as `/name` in a prompt is not seen as an invocation.

`claude-md-long` is measured by the host runner every 10 minutes: it counts lines and characters of each project's `CLAUDE.md` and the files it imports with `@` (one level), never the content. Imports outside the project folder are not counted. The finding names the project, not an agent, so it has no Dismiss and does not show for one agent.

`unused-mcp-server`, `context-heavy`, `cache-misses`, `mcp-tool-load`, `instructions-long`, `effort-max-default` and `claude-md-long` are warnings. The others are information only. MCP servers whose tool list is unknown are not counted. An agent that cannot start (for example an OpenRouter agent without a connection) is shown as `skip` with the reason. `pnpm doctor` only reports; fixes are in Settings → Doctor.

- `pnpm doctor --agents` runs only the Agents section.
- `pnpm -s doctor --json` prints only the findings as JSON, for scripts.
- `pnpm doctor --strict` exits with status 1 when there is a warning or the agents could not be checked. Without `--strict`, findings never change the exit status.

### Doctor in Settings

**Settings → Doctor** shows the same findings grouped by agent, with the numbers behind each one, and the agents that could not be checked with the reason. The agent editor shows a one-line summary ("2 suggestions") that opens this panel for that agent only.

- **Fix** is offered for `effort-max-default`, `heavy-model-light-work`, `heavy-subagent`, `unused-mcp-server` (on a grant the agent has itself) and `unused-skill`. It shows the setting before and after; **Apply fix** saves it like an editor save, with the same checks, and writes an entry to Activity.
- **Undo** in the message after a fix restores the previous values. Undo is refused when the agent was changed after the fix, so it never overwrites a later edit.
- **Dismiss** hides a finding until the agent's settings change; then it shows again if it still applies. Dismissed findings are also left out of `pnpm doctor`. Findings about a department have no Dismiss.
- Other findings have **How to fix** with the steps to take yourself.

## Reset a forgotten password

There is no reset by email or from the login screen. On the computer that runs Crewfloor, with the app running:

```sh
crewfloor reset-password <username>
```

In a clone, run `pnpm auth:reset-password <username>` from its folder; it reads `DATABASE_URL` from `.env`. Both ask for the new password twice without showing it, and sign out every browser of that account. Then sign in with the new password.

## Troubleshooting

Run `pnpm doctor` from the application folder for local service and CLI diagnostics. Background host-runner messages are in `.local/runner.log`; API and worker logs are available with `docker compose logs api worker`.

| What you see                              | What to do                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The page will not open                    | Start Docker Desktop, run `pnpm start:local`, and use `http://127.0.0.1:4311`.                                                                                                                                                                                                                                                                    |
| Login is rejected                         | Use your username and password. The setup screen asks for `APP_TOKEN` from this installation's `.env`, not a provider key or `RUNNER_TOKEN`. Forgot the password: see [Reset a forgotten password](#reset-a-forgotten-password).                                                                                                                  |
| **Host runner offline**                   | Check diagnostics. Start the local stack; if services are already running and no runner is active, use `pnpm runner` in a terminal and keep it open.                                                                                                                                                                                              |
| **Reconnecting**                          | The browser's live-update connection is unavailable. Check API health; this indicator is separate from host-runner availability. Inspect the run list before submitting the same work again.                                                                                                                                                      |
| A run stays **queued**                    | Check the runner and worker, then whether the parallel run limit or the agent's own limit is reached (the run shows why), including runs awaiting approval, and whether a budget card in Approvals is holding it.                                                                                                                                 |
| Codex fails authentication                | Check the configured Codex CLI's local authentication and the run error. The ready badge only establishes CLI availability.                                                                                                                                                                                                                       |
| Claude is unavailable                     | Run `claude auth status`, sign in or configure a host API key, and restart the runner after changing it.                                                                                                                                                                                                                                          |
| Claude login reached its time limit       | Create a long-lived token with `claude setup-token`, set `CLAUDE_CODE_OAUTH_TOKEN` in the host `.env` and restart Crewfloor ([Keep a local sign-in from expiring](#first-time-setup)).                                                                                                                                                            |
| `git push` fails with 403 in a run        | The host `GITHUB_TOKEN` lacks **Contents** or **Pull requests** write access ([Let agents push and open pull requests](#let-agents-push-and-open-pull-requests)).                                                                                                                                                                                 |
| “Project is outside PROJECT_ROOTS”        | Add the project's parent directory to `PROJECT_ROOTS` in `.env`, then restart the runner.                                                                                                                                                                                                                                                         |
| Git base ref fails                        | Check that the project has a commit and that the selected ref resolves to a commit.                                                                                                                                                                                                                                                               |
| A run needs approval                      | Open its pending request, inspect the action, and choose **Approve** or **Reject**.                                                                                                                                                                                                                                                               |
| “Active or unreconciled run”              | Another run or a retained recovery lock owns that folder. Inspect the prior run and follow the [recovery procedure](OPERATIONS.md#recovery-and-backups) before clearing any lock.                                                                                                                                                                 |
| A run is **interrupted** after a crash    | Inspect its files and any surviving provider process before continuing or retrying. Uncertain work is not automatically replayed.                                                                                                                                                                                                                 |
| Events stop arriving from the runner      | The API rejected an event for good (for example its run no longer exists after a restore). The runner moves that file to `outbox-rejected/` in its state folder with a `.reason` file, skips it, and lists it in its errors; later events keep flowing. Rejected files are never re-sent. Network and server errors are retried, not quarantined. |
| Usage or a diff is absent                 | The provider may not have reported usage; non-Git folders have no Git diff. Review the actual files and the errors in the conversation.                                                                                                                                                                                                           |
| A one-time job runs at an unexpected hour | Check the browser's timezone used when entering its date, and the displayed next execution time.                                                                                                                                                                                                                                                  |

For installation details and recovery commands, see the [README](../README.md).
