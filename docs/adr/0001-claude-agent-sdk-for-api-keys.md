# ADR 0001: Claude Agent SDK for API-key connections

- Status: accepted
- Date: 2026-11-24
- Issue: #9
- Replaces: the rule "installed provider CLIs first; SDKs only for capabilities a CLI lacks" (docs/VERIFICATION.md, 2026 history)

## Context

Agents are runtime × connection × model (#7, [DECISIONS.md](../DECISIONS.md) 2026-11-22). Most Claude agents will use an API key on the runner host: an Anthropic key, or an OpenRouter key pointed at OpenRouter's Anthropic-compatible endpoint. Until now every Claude run spawned the user's installed `claude` CLI in stream-json mode (`apps/runner/src/claude.ts`).

For API keys the Claude Agent SDK is the supported programmatic interface. It takes per-agent subagents with their own models, MCP servers, a permission callback and an abort controller as typed options, instead of command-line flags and a hand-written control protocol.

## Decision

- **API-key connections (`anthropic_key`, `openrouter_key`) run on the Claude Agent SDK** (`apps/runner/src/claude-sdk.ts`).
- **The Claude Code CLI adapter stays** for `claude_local_login` and for launches without an agent (no connection to resolve).
- Both adapters share one event mapping (`apps/runner/src/claude-events.ts`), so a run produces the same event types in the same order on either transport.
- The SDK version is pinned exactly in `apps/runner/package.json` and recorded as `CLAUDE_SDK_TESTED_VERSION`, next to `CLAUDE_TESTED_VERSION` for the CLI. The runner heartbeat reports both.

## Policy note

Crewfloor never offers a Claude.ai sign-in and never handles Claude.ai credentials. The "local sign-in" option means the user's own `claude` CLI, already signed in by the user, running on the user's own machine. Crewfloor only starts that CLI; it does not read, copy or forward its login. On a hosted control plane that login serves only runs started by the person it belongs to (#272).

## Consequences

- One more dependency to pin, audit and upgrade (`@anthropic-ai/claude-agent-sdk` and its platform binary).
- The SDK bundles its own Claude Code version, which moves independently of the CLI the user has installed. The two adapters can behave differently between upgrades; the shared event mapping and the protocol fixtures for both keep that visible.
- Credentials still stay on the host: the runner resolves the connection's environment variable when it starts a run and passes it only to the SDK's child process.
