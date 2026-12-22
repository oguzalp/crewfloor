# Product

## What Crewfloor is

Crewfloor is an operating system for a small company of AI agents, run on your own machine first and later on your own domain.

- **Agents** are hired into **departments** (Engineering, QA, Code Review, Marketing, Sales, Support, …) under a **CEO** agent. Each agent has a role, instructions, a runtime, a model, permissions, skills, MCP access, subagents and a budget.
- **Tasks** come from a local database or from trackers (GitHub Issues, Linear first; Jira, Asana, Notion later).
- Agents **hand work to each other** along workflows, for example Developer → QA → PR → Senior review → merge.
- Every **run** is recorded: transcript, tool calls, diff, events, token usage and cost.
- Anything irreversible or outward-facing (merge, email, payment, deletion, budget overrun) goes through an **approval inbox**, according to policy.
- The whole company is visible live in a **3D office**: agents at their desks, work cards flying between desks, raised hands for approvals, desks turning amber or red near budget limits.

It is open source (Apache-2.0), English by default, and generic: it works for any project, not only software.

## Who it is for

1. **A solo founder or small team** who already uses Claude Code / Codex and wants several agents working in parallel, safely, with clear costs, without babysitting terminals.
2. **Open-source contributors** who self-host it.
3. Later, **teams in the cloud** sharing one workspace (F4).

## Principles

1. **Real runtime, no simulation.** Agents run with real tools (files, shell, git, MCP) through real provider runtimes. The office shows what actually happens.
2. **Everything is an event.** Runs, tool calls, hand-offs, approvals and costs are events. Screens, the calendar, budgets and the office animations are all derived from events.
3. **Irreversible means approved.** Merges, sends, payments and deletions are gated by policy. Defaults are conservative; a project can relax them (e.g. auto-merge after a passing review).
4. **Honest numbers.** Token usage and cost come from the provider. Unknown is shown as unknown, never as zero. Estimated costs (local sign-in) are labelled as estimates.
5. **Provider-agnostic.** Runtimes, models, trackers, TTS and hosting sit behind adapters.
6. **Credentials stay on the host.** The control plane never holds provider secrets.
7. **Local-first, cloud-ready.** Single user on a laptop today; the data model and runner protocol already allow a cloud control plane with remote runners.
8. **Design-first.** UI changes are prototyped and approved before they are built.

## Feature scope

Milestones are defined in [ROADMAP.md](ROADMAP.md).

| Area                  | What it includes                                                                                                                    | Milestone                                  |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Agents                | Role, department, reports-to, instructions, runtime, connection, model + effort, permissions, skills, MCP access, voice, budget     | F1 (schema in F0)                          |
| Subagents             | Specialists an agent can start, each with its own model and tool limits; cost rolls up to the parent                                | F1                                         |
| Agent templates       | "Hire from a template": built-in templates, department packs, and agents saved as templates                                         | F2                                         |
| Org chart             | CEO + departments; agents report to agents                                                                                          | F1                                         |
| Tasks                 | Local tasks; GitHub Issues and Linear adapters with two-way status sync                                                             | F1                                         |
| More trackers         | Jira, Asana, Notion                                                                                                                 | F4                                         |
| Runs                  | Transcript, diff, events, subagents, cost; cancel, continue, retry in a new worktree                                                | F0 (exists), F1 (new UI)                   |
| Approvals             | One inbox for permission requests, merges, outward actions, budget overruns                                                         | exists, F1 (new UI)                        |
| Budgets               | Per agent / department / project / workspace; daily, weekly, monthly; per-run cap; warn at a threshold, stop at the limit           | F0 (recording), F1 (enforcement)           |
| Skills & plugins      | Show project skills (loaded from the repo in runs), versioned custom skills, install from git or a marketplace with pinned versions | exists (skills), F1 (new UI), F4 (install) |
| MCP connections       | Registry, credential reference, health, allow/deny per agent or department                                                          | F1                                         |
| Workflows & hand-offs | Steps, roles, conditions, loop limit, escalation, approval points; agents call the platform's own MCP tools                         | F2                                         |
| Schedules & routines  | Cron + time zone, "needs my OK", one catch-up for missed runs                                                                       | exists (#50)                               |
| Calendar              | Finished runs, scheduled tasks, routines projected forward, milestones                                                              | F2                                         |
| CEO chat              | One natural-language entry point; the CEO splits work across departments                                                            | F2                                         |
| Goals                 | Tasks link to goals so agents see the "why"; Run goal works through them (#154)                                                     | exists (#53)                               |
| 3D office             | Departments, desks, live states, hand-off and subagent animations, external sessions as guests                                      | F1 (live data), F3 (polish)                |
| Voice                 | Per-agent TTS for summaries and approvals; push-to-talk to the CEO                                                                  | F3                                         |
| External sessions     | Observe Claude Code, Codex and Cursor sessions started outside Crewfloor (observation only)                                         | exists, F1 (new UI)                        |
| Kill switch           | Stop everything, a department or one agent                                                                                          | F0 (shell), F1                             |
| Quality metrics       | Success rate, review pass rate, cost per finished task                                                                              | F3                                         |
| Settings              | Runtimes and keys, price book, policies, notifications, backup and restore                                                          | F1                                         |
| Webhooks              | GitHub / tracker events trigger agents                                                                                              | F4                                         |
| Cloud                 | Auth, multiple workspaces and roles, remote runners, deployment on a domain                                                         | F4                                         |

## Out of scope (for now)

- Offering Claude.ai sign-in inside Crewfloor. A user may run **their own** Claude Code CLI on **their own** machine; the documented path is an API key. See [DECISIONS.md](DECISIONS.md).
- Multi-user accounts and teams before F4.
- Replaying uncertain coding runs automatically.
- Copying code, assets, names or the exact look of other agent offices (see [DECISIONS.md](DECISIONS.md)).

## Vocabulary

| Term             | Meaning                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------- |
| Workspace        | The tenant that owns everything. One per install today.                                                       |
| Project          | A folder or repository agents work in, with its isolation and merge policy.                                   |
| Department       | A group of agents with a colour and an area in the office.                                                    |
| Agent            | A configured worker: role + runtime + connection + model + permissions + skills + MCP + budget.               |
| Subagent         | A specialist an agent starts inside its own run.                                                              |
| Runtime          | How an agent executes: Claude Agent SDK, Claude Code CLI (local sign-in), Codex CLI, or the OpenRouter loop.  |
| Connection       | Which credential pays: Anthropic API key, OpenRouter key, OpenAI key, or a local sign-in. Stored on the host. |
| Task             | A unit of work, local or from a tracker.                                                                      |
| Run              | One execution of an agent on a task. Has events, usage, cost, and a worktree for code.                        |
| Hand-off         | An agent passing a task to another agent.                                                                     |
| Workflow         | A defined chain of hand-offs with conditions and approval points.                                             |
| Approval         | A decision a human makes before an agent may act.                                                             |
| External session | A Claude Code / Codex / Cursor session started outside Crewfloor, observed through hooks.                     |
| Gate             | The exit check of a milestone.                                                                                |
