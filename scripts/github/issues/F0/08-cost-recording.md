---
title: Price book and per-run cost recording
labels: type:feat,area:db,area:runner
---

## Why

Budgets need trustworthy numbers. The Claude adapter already forwards `usage` and `total_cost_usd`; Codex and OpenRouter report usage differently, and nothing is stored per run or per model today.

## Depends on

Agent configuration schema: runtime, connection, model, permissions, budget, subagents

## Scope — in

- `price_book` table: model id, USD per 1M input, output, cache-write and cache-read tokens, `valid_from`. Seeded from a JSON file in the repo; editable later in Settings.
- `run_usage` rows per run and per model: token counts as reported by the provider, cost computed from the price book valid at run time, plus the provider-reported cost when available.
- Subagent usage rolls up to its parent run.
- Runs on a local Claude Code sign-in are flagged `billing: estimated`; API-key runs `billing: api`.
- `GET /api/v1/usage?groupBy=agent|model|day&from&to`.

## Scope — out

- Enforcing limits and the Budget screen (F1).

## Technical shape

Usage is recorded from runner events (`usage` event type), idempotent on event id. Never invent numbers: if a provider reports nothing, store nothing and mark the run `usage: unknown`.

## Acceptance criteria

- [ ] A finished run has usage rows per model and a computed cost that matches the price book within rounding.
- [ ] Replaying the same usage events does not double-count.
- [ ] Changing a price does not change past runs' cost.
- [ ] A run with no reported usage shows "unknown", not zero.

## Tests

Unit tests for cost calculation; integration tests for idempotent recording and the usage endpoint; protocol fixtures for Claude and Codex usage events.
