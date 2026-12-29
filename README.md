# Crewfloor

**An office for your AI coding agents.** Hire Claude and Codex agents into departments, hand them tasks from your trackers, let them pass work to each other, and watch the whole team work live, in a 3D office or a plain list. Every run, tool call, diff, approval and cent of cost is recorded.

**[Website and help](https://oguzalp.github.io/crewfloor/)** · **[Live demo](https://crewfloor-demo.alpineagent.digital)** (made-up team, read-only)

Crewfloor runs on your own machine first: your project folders and API keys stay there, and agents send the AI provider you choose only what they need for a task. When you want a team setup, the same app runs on your own domain with runners on the machines that hold the code.

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

![The Crewfloor office: agents at their desks, one of them waiting for approval](docs/images/office.webp)

## What you get

- **A live office.** Agents sit at desks grouped by department, with a CEO at the head. You can see who is working, who is using a tool, who is waiting for your approval and who is over budget. There are 3D and list views, day and night modes, and light and dark themes.
- **Agents you configure once.** Each agent has a role, instructions, a runtime, a model, permissions, skills, MCP servers, subagents and a budget. You can hire agents from templates and arrange them in an org chart with reporting lines.
- **Real runtimes, not a simulation.** Agents run on the **Claude Agent SDK** (API key), the **Claude Code CLI** (your own local sign-in), the **Codex CLI**, or an **OpenRouter** loop for agents that don't write code.
- **Tasks from where they already are.** Tasks can live in Crewfloor itself or be imported from **GitHub Issues, Linear, Jira, Asana and Notion**. Inbound webhooks keep them in sync, and goals group tasks into outcomes.
- **Workflows and hand-offs.** A task can move through a workflow such as Developer → QA → review → merge. Steps can loop back on failure, require approvals, and use a merge gate. You can run a whole backlog through a workflow in one go.
- **Guarded autonomy.** Anything irreversible or outward-facing waits in an **approval inbox**. A kill switch pauses or stops everything, or a single agent or department.
- **Safe isolation.** Every run gets its own **git worktree**, and a folder that isn't a Git repository gets one writer at a time. A run whose outcome is uncertain is never replayed automatically.
- **Costs you can trust.** Token usage and cost appear only when the provider reports them. Budgets can be set per agent, department, project or workspace. A run that would go over a budget waits for your approval.
- **Schedules and a calendar.** You can create one-time jobs and cron schedules, and see past runs and upcoming work in one calendar.
- **Chat with the CEO or with any agent.** Give the CEO a goal and it plans the tasks, or @mention one agent directly. Voice input and spoken replies are both available.
- **Observation of sessions started elsewhere.** Claude Code, Codex and Cursor sessions that you start in your own terminal or editor show up as guests in the office.
- **Team ready.** Members get one of four roles (viewer, member, admin, owner) and join through invite links. Every change is written to an audit log. Remote runners let a team share one control plane.

### Agents

Hire agents from templates and arrange who reports to whom.

![Org chart with a tech lead, a product manager and their teams](docs/images/agents.webp)

### Workflows

Draw the steps a task goes through. A failed check sends it back, and a blocked agent sends it to you.

![Workflow diagram: Develop, Test, Review and Merge, with failed steps going back to Develop](docs/images/workflow.webp)

### Runs

Read a run like a conversation, with the changed files beside it.

![A finished run: the conversation in the middle, the changed files on the right](docs/images/runs.webp)

| Tasks                                                 | Goals                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------- |
| ![Task board with priorities](docs/images/tasks.webp) | ![A goal with its tasks and progress](docs/images/goals.webp) |
| **Budgets**                                           | **Calendar**                                                  |
| ![Spending and budgets](docs/images/budget.webp)      | ![Calendar of runs](docs/images/calendar.webp)                |

![The office in light mode](docs/images/office-light.webp)

## How it works

```text
Browser ──▶ web (Next.js) :4311 ──▶ api (Express) :4310 ──▶ PostgreSQL
                                        ▲                      ▲
                                        │ runner protocol      │ worker (pg-boss):
                                        │ (outbound only)      │ dispatch, schedules, sync
                                  host runner  ── your project folders, git worktrees
                                        │
                     Claude Agent SDK · Claude Code CLI · Codex CLI · OpenRouter
```

- The **control plane** (web, API, worker, PostgreSQL) runs in Docker. It never holds a provider key.
- The **runner** is a native Node process on the machine that has your code. It starts the agents, keeps a durable journal, and connects out to the API. On a single machine, one runner is started for you. A team can add more runners on other machines.
- Provider keys stay on the runner host, either as environment variables or as keys you paste in Settings. A pasted key is encrypted in your browser to the runner's own key, so the API and database only ever see ciphertext.

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

> [!IMPORTANT]
> **Agents are not separated from the runner's keys yet.** They run as the same operating system user as the runner, so an agent that may run commands can reach the provider keys and other files on that machine. A Git worktree keeps changes apart, but it is not a sandbox. Keep **Run commands** on **Ask** until you trust an agent, and give the runner its own user or VM on a server. See [SECURITY.md](SECURITY.md#known-limits); isolation per run is planned in [#124](https://github.com/oguzalp/crewfloor/issues/124).

## Quick start (your own machine)

You need [Docker](https://docs.docker.com/get-docker/), running, and Git. Then:

```sh
curl -fsSL https://oguzalp.github.io/crewfloor/install.sh | bash
```

It installs the newest release in `~/.crewfloor`, starts it and opens your browser with the one-time setup token filled in. It never uses `sudo`. When your computer has no Node.js 22.12 or newer, it downloads a private copy for itself. Running it again updates or repairs the install, and your data stays. It works on macOS and Linux, and on Windows inside [WSL2](https://learn.microsoft.com/windows/wsl/install); it is used most on macOS.

To run agents, you also need at least one of these:

- an Anthropic API key, or
- the [Claude Code](https://docs.anthropic.com/en/docs/claude-code) CLI signed in with your own account, or
- the [Codex](https://github.com/openai/codex) CLI, or
- an OpenRouter key.

Open **http://127.0.0.1:4311**. Then:

1. **Create your account.** The setup screen asks once for the setup token, which `crewfloor start` prints until an account exists, then a username and a password. That account is the owner.
2. **Check the runner.** In **Settings → Runtimes**, confirm the runner is online and see which runtimes it found.
3. **Add a connection.** In **Settings → Connections**, add an API key (pasted, or the name of a variable in `.env`) or choose your local Claude Code / Codex sign-in.
4. **Add a project.** Start a new one from a name, or connect a folder under `PROJECT_ROOTS` (default `~/Projects`).
5. **Hire an agent.** Go to **Agents → Hire from a template**, or create one from scratch.
6. **Create a task and launch it.** Then follow the run in the office or on the run page, and answer approval requests as they come.

The [user guide](docs/USER_GUIDE.md) covers every screen step by step.

### Everyday commands

```sh
crewfloor start       # start Crewfloor, for example after your computer restarted
crewfloor stop        # stop it; your data is kept
crewfloor status      # what is running
crewfloor open        # open the app in your browser
crewfloor logs        # follow the logs (or one: runner, api, worker, web)
crewfloor update      # back up, then move to the newest release
crewfloor backup      # back up the database
crewfloor doctor      # check Docker, the services, the runner and your agents
crewfloor reset-password <username>   # set a new password
crewfloor config      # where the settings file is
crewfloor uninstall   # remove Crewfloor and keep your data (--delete-data removes both)
```

`crewfloor help` lists the rest. [Operations](docs/OPERATIONS.md#the-crewfloor-command) has the details.

### From a clone

To change Crewfloor's code, or to run it without the installer, you also need Node.js 22.12 or newer and pnpm 11.10 (`corepack enable` installs it):

```sh
git clone https://github.com/oguzalp/crewfloor && cd crewfloor
pnpm install
pnpm setup          # creates .env with fresh APP_TOKEN, RUNNER_TOKEN and CREWFLOOR_SECRET_KEY
pnpm start:local    # builds and starts everything; run it again after an update
pnpm stop:local     # stop the runner and services; data is kept
pnpm runner         # run the host runner in the foreground (after changing .env)
pnpm seed:demo      # add a small demo team to an empty install
```

`pnpm doctor`, `pnpm backup` and `pnpm restore` do what the `crewfloor` commands of that name do. The setup token is `APP_TOKEN` in `.env`. `.env` is a hidden file (its name starts with a dot): list it with `ls -la`, or press **Cmd+Shift+.** in the macOS Finder.

**Two copies on one machine** (an install and a clone, or two clones) share the same Docker project, ports and database volume. Stop the first one before you start the other, and to keep their data apart, add a volume name to the second one's `.env` before its first start:

```sh
echo 'DB_VOLUME=crewfloor-test_postgres-data' >> .env
```

Logs: `.local/runner.log` for the runner, and `docker compose logs api worker web` for the services.

## Run it on a server (Docker Compose)

For a team, put the control plane on a domain behind HTTPS and keep runners on the machines that hold the code and keys. Everything you need is in [`deploy/`](deploy):

```sh
git clone https://github.com/oguzalp/crewfloor && cd crewfloor/deploy
cp prod.env.example .env          # DOMAIN, SITE_ADDRESS, DATABASE_URL, APP_TOKEN, CREWFLOOR_VERSION
docker compose -f compose.prod.yaml -f compose.vm.yaml up -d
```

- `compose.prod.yaml` runs Caddy, the API, the worker and the web app. PostgreSQL is your own, managed or self-hosted. Caddy gets a TLS certificate for your domain.
- On Coolify, Easypanel or another panel with its own proxy, use `compose.coolify.yaml` or `compose.prod.yaml` with `SITE_ADDRESS=:80`.
- After the first sign-in, add runners in **Settings → Runners**. Each runner gets its own token and connects out over HTTPS.

The full guide, covering TLS, backups, upgrades, rollback and releasing images, is in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). [`compose.demo.yaml`](deploy/compose.demo.yaml) runs a read-only public demo with simulated agents.

## Configuration

The installer (or `pnpm setup` in a clone) writes `.env` from [`.env.example`](.env.example); `crewfloor config` shows where it is. The settings you are most likely to change:

| Setting                                                                                      | What it does                                                                                                               |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `APP_TOKEN`                                                                                  | One-time setup token. The app asks for it once, when you create the owner account.                                         |
| `RUNNER_TOKEN`                                                                               | Connects the local runner to the API. Keep it private and different from `APP_TOKEN`.                                      |
| `CREWFLOOR_SECRET_KEY`                                                                       | Seals tracker webhook secrets and notification webhooks (`openssl rand -base64 32`). Without it, trackers are polled only. |
| `PROJECT_ROOTS`                                                                              | Comma-separated folders agents may work in. Default `~/Projects`.                                                          |
| `ANTHROPIC_API_KEY`                                                                          | Optional. Host only, never passed into Docker. An agent's API-key connection can name this or any other variable.          |
| `GITHUB_TOKEN`, `LINEAR_API_KEY`, `JIRA_API_TOKEN`, `ASANA_ACCESS_TOKEN`, `NOTION_API_TOKEN` | Optional tracker credentials, named by a connection in Settings. You can also paste them in the UI instead.                |
| `CLAUDE_BIN`, `CODEX_BIN`                                                                    | CLI executables. Defaults are `claude` and `codex`. An absolute path also works.                                           |
| `DATABASE_URL`, `API_URL`, `WEB_ORIGIN`                                                      | Where the services live. The defaults fit the local setup.                                                                 |

After changing `.env`, run `crewfloor restart` (in a clone: `pnpm stop:local && pnpm start:local`). Wait for active runs to finish first.

Back up `.env` and the runner key (`~/.crewfloor/runner-key`) safely. Keys pasted in Settings are sealed to that key and cannot be opened without it. Backups, restore and recovery after a crash are covered in [docs/OPERATIONS.md](docs/OPERATIONS.md).

## Documentation

- [Help](https://oguzalp.github.io/crewfloor/docs/): plain-language guide for everyone, from install to workflows. Its source is in [`website/`](website).
- [User guide](docs/USER_GUIDE.md): the full reference, every screen and setting.
- [Product](docs/PRODUCT.md), [Architecture](docs/ARCHITECTURE.md), [Design](docs/DESIGN.md), [Decisions](docs/DECISIONS.md), [Glossary](docs/GLOSSARY.md).
- [Operations](docs/OPERATIONS.md): backups, restore, recovery, API contracts, known boundaries.
- [Deployment](docs/DEPLOYMENT.md): running on a domain, runners, backups, upgrades.
- [Roadmap](docs/ROADMAP.md) and [open issues](https://github.com/oguzalp/crewfloor/issues).

## Development

```sh
docker compose up -d db
pnpm db:migrate
pnpm dev            # API, worker, runner and Next.js dev server together
```

Stop the Docker api, worker and web services first, so their ports don't conflict. Before opening a pull request, run the gate:

```sh
pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm build
```

Add `pnpm test:integration` for database changes and `pnpm test:e2e` for screen changes. Both are described in [CONTRIBUTING.md](CONTRIBUTING.md). Unit and protocol tests use fixtures and never call a paid model.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Commits need a DCO sign-off (`git commit -s`). Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately as described in [SECURITY.md](SECURITY.md).

## License

Crewfloor is licensed under [Apache-2.0](LICENSE). "Crewfloor" and its logo identify this project; please don't use them for a fork in a way that suggests it is the official project. The app logos in `apps/web/components/mcp/logos` belong to their owners; they only show which app Crewfloor connects to and imply no endorsement.
