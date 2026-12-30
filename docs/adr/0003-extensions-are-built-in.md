# ADR 0003: Extensions are trusted code, added when Crewfloor is built

- Status: accepted
- Date: 2026-12-30
- Issue: #17

## Context

Crewfloor is open core: features outside this repository must plug in without a fork. Such a feature needs routes, tables, runner commands and screens. #4 plans packages installed at runtime, which never run code.

## Decision

- Code extensions live in `extensions/<id>` and are compiled in. Each app has one registry file, empty here; a distribution edits only those.
- They are trusted and not sandboxed. They import published entry points (`@crewfloor/api/extension`), versioned by `apiVersion`.
- Each has its own PostgreSQL schema with its own migration numbers, not a table prefix in `public`.
- #17 comes before #4. #4 reuses the manifest for data-only packages and still never runs their code.
- An extension point is added when a real extension needs it.

## Why

- Next.js compiles screens at build time, so loading them later would need a second way to deliver a UI.
- Code in the API process can read the whole database. Loading it at runtime from a URL would need signing, isolation and a permission model first.
- A static list is type-checked and has no loader to maintain. Core never edits the registry files again, so merging core into a distribution does not conflict there.
- A schema cannot collide with core's names, and dropping it removes the extension's data completely.

## Consequences

- Adding an extension needs a build. The ready-made images hold none.
- An extension outside the distribution's lockfile needs `pnpm install` before a build; an install command for third-party extensions is a later step.
- A restore drops extension schemas first: their foreign keys would stop a backup that does not know them.
