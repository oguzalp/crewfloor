---
title: Agent configuration schema: runtime, connection, model, permissions, budget, subagents
labels: type:feat,area:db,area:api,needs-scoping
---

## Why

An agent in Crewfloor is more than a preset: it has a role, a department, who it reports to, a runtime (Claude Agent SDK, Codex CLI, OpenRouter), a connection (which key pays), a model and effort, permissions, skills, MCP access, subagents with their own models, and budget limits. Today `presets.data` is an untyped JSON blob.

## Depends on

Rename agent-manager to Crewfloor

## Scope — in

- Tables (Drizzle + versioned SQL migration): `departments`, `agents`, `agent_subagents`, `agent_skills`, `agent_mcp_grants`, `connections` (a reference to a host-side credential, never the secret itself).
- Agent fields: name, role, department, reports-to, runtime, connection, model, effort, instructions, permissions (read, write, bash, push, merge, external → allow/ask/deny), monthly budget, per-run cap, warning threshold, voice, avatar colour.
- Zod contracts in `packages/shared`; CRUD endpoints under `/api/v1/agents` following the existing route/service pattern.
- Migration of existing presets into agents (one agent per preset, defaults for the new fields).
- Runs reference `agent_id`.

## Scope — out

- The agent editor UI (F1). Enforcing budgets (F1). Workflows (F2).

## Technical shape

To be written by scoping: table definitions, how `connections` resolve to host credentials in the runner without the API ever holding a secret, and how the Codex and Claude adapters read permissions.

## Acceptance criteria

- [ ] Migration applies on an existing database with presets and is reversible in a scratch database.
- [ ] CRUD endpoints validate with zod and reject unknown runtimes, models outside the runtime's list (except OpenRouter free text), and negative budgets.
- [ ] No API response or log contains a credential value.

## Tests

Integration tests against PostgreSQL for migration, CRUD and validation; unit tests for the zod contracts.
