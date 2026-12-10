# Contributing to Crewfloor

Thanks for your interest. Crewfloor is a local-first, single-user office for AI agents. It is developed in the open and licensed under [Apache-2.0](LICENSE); by contributing you agree that your contribution is licensed under the same terms (see [Sign your commits](#sign-your-commits-dco)).

## Before you start

- Read [docs/README.md](docs/README.md) and the documents it points to (product, architecture, design, decisions).
- Look for an existing issue on [oguzalp/crewfloor](https://github.com/oguzalp/crewfloor/issues). For anything larger than a small fix, open or comment on an issue first so we can agree on the scope.
- Security problems go through [SECURITY.md](SECURITY.md), not public issues.

## Making a change

1. Fork the repository and create a branch named `<issue>-<short-slug>`.
2. Set up the project as described in the [README](README.md) (`pnpm install`, `pnpm setup`).
3. Follow the engineering rules in [AGENTS.md](AGENTS.md): TypeScript without `any`, zod at boundaries, small focused modules, tests with the code.
4. Keep the safety invariants in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): provider credentials stay on the host, uncertain runs are never replayed, usage figures are only what providers report.
5. Update the matching document in `docs/` when you change behaviour, architecture or a decision.

## Checks

Run the full gate locally before opening a pull request; CI is not run automatically:

```sh
pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm build
```

Add `pnpm test:integration` for database changes and `pnpm test:e2e` for screen changes (see the README). Do not commit secrets, `.env` files or machine-specific settings.

## Sign your commits (DCO)

Every commit must carry a `Signed-off-by` line, which certifies the [Developer Certificate of Origin 1.1](https://developercertificate.org/): you wrote the change, or otherwise have the right to submit it under the project's license. Add it with `git commit -s`; the name and email must match the commit author. A pull request with unsigned commits is not merged; fix it with `git rebase --signoff main` and a force-push to your branch.

## Pull requests

- Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:` …) and reference the issue (`Refs #123`).
- Describe what changed, why, and how you verified it.
- Keep pull requests focused; unrelated refactors belong in their own change.

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
