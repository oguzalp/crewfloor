---
title: Claude runtime on the Agent SDK, CLI kept for local sign-in
labels: type:feat,area:runner,needs-scoping
---

## Why

Crewfloor's default for Claude agents is an API key (Anthropic, or OpenRouter pointed at its Anthropic-compatible endpoint). The Claude Agent SDK is the supported programmatic interface for that and gives subagents with their own models, hooks, MCP and permission callbacks in-process. The current adapter spawns the installed `claude` CLI in stream-json mode; that stays as the "local Claude Code sign-in" option.

The repo's current rule says "installed CLIs first; SDK only for capabilities unavailable through a CLI". This issue changes that rule, so it needs a decision record.

## Depends on

Agent configuration schema: runtime, connection, model, permissions, budget, subagents

## Scope — in

- ADR: why the SDK becomes the default for API-key connections, what stays on the CLI, and the policy note (third-party products must not offer Claude.ai sign-in; the CLI option is the user's own CLI on their own machine).
- `apps/runner` adapter `claude-sdk`: launch, continue, stream events, permission requests → approvals, subagent parentage from provider ids, usage, cancellation — the same contract as the CLI adapter.
- Connection resolution on the host: `ANTHROPIC_API_KEY`, or OpenRouter (`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, empty `ANTHROPIC_API_KEY`).
- The agent's subagents, skills and MCP grants are passed to the session.
- Worktree isolation and folder locks unchanged.

## Scope — out

- Codex adapter changes. The OpenRouter-native loop for non-coding agents (F1).

## Technical shape

To be written by scoping, against `apps/runner/src/claude.ts` (current CLI adapter, ~280 lines) and its protocol fixtures.

## Acceptance criteria

- [ ] ADR merged before the adapter.
- [ ] With an Anthropic key, a run launches, streams, asks for a permission, continues, and reports usage — same events as the CLI adapter.
- [ ] With an OpenRouter key and an Anthropic model, the same run works.
- [ ] Subagent events link to the parent by provider id.
- [ ] No credential reaches the API, the database or logs.

## Tests

Protocol fixtures for the SDK adapter (success, denial, failure, cancellation, uncertain EOF) without provider calls; one opt-in live check (`pnpm test:live`, costs money, never in CI).
