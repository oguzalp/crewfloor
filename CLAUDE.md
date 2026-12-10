# Working memory

## Project

Crewfloor (formerly Agent Manager): local-first, single-user AI agent office. Open source; personal notes leave the tree in the open-source readiness issue.

## Decisions

| Area               | Choice                                                                                                                                                                        |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stack              | Next.js, React, shadcn/ui, Tailwind, Express, PostgreSQL, Drizzle, pg-boss (no Redis)                                                                                         |
| Runtime            | Docker services plus native host runner                                                                                                                                       |
| Runtimes           | Agent = runtime × connection × model: Claude Agent SDK for API keys, Claude Code CLI for own local sign-in and agentless launches (ADR 0001), Codex CLI, OpenRouter loop (F1) |
| Credentials        | API keys (Anthropic, OpenRouter, OpenAI) on the runner host, resolved per connection at run start; no Claude.ai login offered by the product                                  |
| Permissions        | Guarded autonomy, approval inbox                                                                                                                                              |
| Isolation          | Git worktree per run; lock non-Git working folders                                                                                                                            |
| Design             | Graphite, teal, Geist; dark and light themes                                                                                                                                  |
| Language / license | English UI; Apache-2.0                                                                                                                                                        |
| Tracker            | GitHub Issues on oguzalp/crewfloor, milestones F0–F4 (since 2026-11-22)                                                                                                       |

## Working conventions

- Follow AGENTS.md for engineering rules.
- Run the gate locally before opening a PR; GitHub CI is manual-only. No automatic QA review agent.
- Track development in GitHub Issues (`start-work-item` / `close-work-item` skills); product tasks live in PostgreSQL. TASKS.md is history only.
- Stable prompts, selective context, provider-managed caching; report observed metrics only.
- Development of this repo: agents never push to `main`; Oguz merges, except `scripts/autoloop/loop.sh` (default-on since 2026-11-28), which squash-merges a PR only after a qa-engineer `✅ Safe to merge` verdict. (The product's own merge policy for user projects is a separate, configurable feature: see docs/DECISIONS.md.)
- Never replay uncertain runs.
- Cursor and DeepSeek execution adapters are follow-on work. Global local-session observation supports Claude Code, Codex, and Cursor hooks.
- User preference: keep token use efficient; warn before substantial context expansion or paid provider checks, suggest concrete savings, and report only measured usage.

## Deeper context

- AGENTS.md → _Agent team_: solution-architect (Opus), senior-developer (Opus), qa-engineer (Opus, off unless Oguz asks) and how they hand off.
- docs/README.md: start here. Product, architecture, design, roadmap and decisions; read it before building anything.

- docs/ARCHITECTURE.md: architecture; docs/VERIFICATION.md: verification history.
- docs/GLOSSARY.md: terminology.
