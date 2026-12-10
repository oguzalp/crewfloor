# Roadmap

Crewfloor is built in five milestones. Each ends with a **gate**: an end-to-end check that must pass before the next milestone starts. GitHub milestones `F0 · Foundation` … `F4 · Expansion + cloud` hold the issues; **GitHub is the source of truth for status**, this file describes scope and order.

## Rules for picking and writing work

- Work the lowest open milestone. Never start a later milestone's issue while an earlier one is open, unless Oguz says so.
- One issue in progress at a time; one issue = one branch `<n>-<slug>` = one PR into `main`, squash-merged by Oguz.
- `manual` issues are Oguz's; `needs-scoping` issues get a written scope (as an issue comment) and Oguz's approval before code; the `gate` issue runs last.
- Honour **Depends on** in each brief.
- New issues use the work-item template: why, depends on, scope in/out, technical shape, acceptance criteria, tests. Write them so an agent with no prior context can build them.
- Issues for a milestone are written when its inputs are known. F1's issues are drafted after #7 (agent schema) is scoped.

## F0 · Foundation

**Goal:** the inherited Agent Manager becomes Crewfloor, ready for open source, with CI, the new design system and shell, the agent schema, the SDK runtime and cost recording.

| #   | Issue                                                                 | Labels        | Status (2026-11-23)                                                                  |
| --- | --------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------ |
| 1   | Freeze the classic UI as `v0-classic`, default branch `main`          | manual        | Tag and `main` done; confirm GitHub default branch and branch protection, then close |
| 2   | Rename agent-manager to Crewfloor                                     |               | Merged (#12); macOS Docker start and `pnpm backup` still to confirm                  |
| 3   | Open-source readiness: license, contributing, security, personal data |               | License decided: **Apache-2.0**                                                      |
| 4   | CI: lint, typecheck, test, build                                      |               | Merged (#11); make the two jobs required checks                                      |
| 5   | Design tokens and theme from the prototype                            |               | Next up                                                                              |
| 6   | New app shell                                                         |               | After #5                                                                             |
| 7   | Agent configuration schema                                            | needs-scoping |                                                                                      |
| 8   | Price book and per-run cost recording                                 |               | After #7                                                                             |
| 9   | Claude runtime on the Agent SDK, CLI kept for local sign-in           | needs-scoping | After #7; ADR first                                                                  |
| 10  | F0 gate                                                               | gate          | Last                                                                                 |

**Gate (#10):** on a fresh clone, following only README and CONTRIBUTING: set up, create an SDK agent with an API-key connection, run a task on a test repository, watch it in the new shell (activity, run, an approval), and read its usage and cost from `/api/v1/usage`.

## F1 · Management core + live office

**Goal:** you manage a company of agents from the new UI and watch them live in the office.

- Agents and subagents: list, org chart, editor (all sections in [DESIGN.md](DESIGN.md#agent-editor)), templates seed.
- OpenRouter loop runtime for non-coding agents.
- Task adapters: local, **GitHub Issues**, Linear; two-way status, outbound comments and links (inbound comments are read live in F2); tasks board.
- Runs screen in the new shell: transcript, diff, events, subagents, controls (parity with the classic UI).
- Approvals inbox and Activity panel on live events.
- Budgets: reservation, warning, hard stop, approval to raise; Budget screen.
- MCP registry: servers, health, grants per agent/department; MCP screen.
- Skills screen with version history, compare, pinned revisions per agent and conflict handling (#38).
- External sessions screen and guests in the office.
- Settings: runtimes and connections, price book, policies, backup and restore.
- **3D office on live data:** departments and desks from the database, state animations from events, agent panel, kill switch per agent/department.
- Remove the classic UI once parity is confirmed (done in #44; checklist in [CLASSIC_PARITY.md](CLASSIC_PARITY.md)).

**Gate:** create a Developer agent in the editor, give it a local task, watch it work in the office, approve a permission, stay within budget, see the run's diff and cost.

## F2 · Autonomous flow

- Workflows (data + editor), hand-offs, loop limit and escalation, merge policy per project (automatic after a passing review by default, changeable).
- Platform MCP server (`read_task`, `report_progress`, `comment`, `handoff`, `assign_task`, `request_approval`).
- Routines on top of schedules ("needs my OK", one catch-up), Calendar screen.
- CEO chat: natural-language tasks split across departments; command bar wired to it.
- Agent templates ("hire from a template"), goals.

**Gate:** a real issue goes Developer → QA → PR → Senior review → merge without a human except the configured approvals, with the whole chain visible in the office and the calendar.

## F3 · Office polish + voice

- Office animations beyond the basics (walking hand-offs, team table, error effects), day/night, 2D list mode.
- Voice: per-agent TTS (browser locally, a provider in the cloud), push-to-talk to the CEO.
- Quality metrics per agent.
- Performance: 60 fps on a MacBook with 50+ agents; instancing, LOD, pausing off-screen work; `prefers-reduced-motion`.

**Gate:** the office stays smooth and accurate through a busy day of real runs.

## F4 · Expansion + cloud

- Jira, Asana, Notion adapters; plugin install from git or a marketplace with pinned versions.
- Auth and roles (owner, admin, member, viewer) with an audit log, in one workspace (#66).
- Several workspaces per instance (tenancy), after remote runners (#260).
- Remote runners registering with a token; inbound webhooks (GitHub, trackers).
- Deployment on a domain (Docker images, managed PostgreSQL, TLS).

**Gate:** a second project runs on a remote runner against the cloud control plane, with two users in one workspace.
