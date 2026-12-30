# Crewfloor documentation

Crewfloor is a local-first, open-source office for AI agents: you hire agents into departments, give them work from any tracker, let them hand work to each other under budgets and approvals, and watch it all happen live in a 3D office.

These documents are written for **people and coding agents alike**. An agent starting a session has no memory of earlier conversations; everything it needs to know about _what_ we are building and _how_ lives here, in `CLAUDE.md` / `AGENTS.md`, and in the GitHub issues.

## Reading order for an agent

1. `CLAUDE.md` and `AGENTS.md` (repo root): working rules, gate, safety invariants.
2. The GitHub issue you are working on (via the `start-work-item` skill). The issue brief is your contract.
3. The documents below that your issue touches:

| Document                                         | Read it when                                                                      |
| ------------------------------------------------ | --------------------------------------------------------------------------------- |
| [PRODUCT.md](PRODUCT.md)                         | You need to know what a feature is for, who uses it, or what is out of scope      |
| [ARCHITECTURE.md](ARCHITECTURE.md)               | You touch the API, worker, runner, adapters, database or events                   |
| [EXTENSIONS.md](EXTENSIONS.md)                   | You write, add or remove an extension, or change what one can use                 |
| [DESIGN.md](DESIGN.md)                           | You touch anything in `apps/web`                                                  |
| [ROADMAP.md](ROADMAP.md)                         | You pick work, scope an issue, or write new issues                                |
| [DECISIONS.md](DECISIONS.md)                     | You are about to change something that looks like an established choice           |
| [USER_GUIDE.md](USER_GUIDE.md)                   | You change user-visible behaviour (and must update the guide)                     |
| [website/](../website/README.md)                 | You change something a new user sees: the public site and its plain-language help |
| [API.md](API.md)                                 | You call or change the REST API (tokens, scopes, conventions, OpenAPI)            |
| [OPERATIONS.md](OPERATIONS.md)                   | You touch backups, restore, recovery or the API contracts                         |
| [DEPLOYMENT.md](DEPLOYMENT.md)                   | You deploy, upgrade or release the hosted control plane                           |
| [GLOSSARY.md](GLOSSARY.md)                       | You meet a domain term (run, session, task, runner) and need its meaning          |
| [VERIFICATION.md](VERIFICATION.md)               | You need past acceptance evidence; it is history, not status                      |
| [CLASSIC_PARITY.md](CLASSIC_PARITY.md)           | You look for where a classic UI action lives in the shell                         |
| [design/prototype/](design/prototype/index.html) | You build UI: open it in a browser, it is the approved look and behaviour         |

## Sources of truth

- **Delivery status:** GitHub Issues on `oguzalp/crewfloor`, milestones F0–F4. Nothing else is status: not `TASKS.md` (history), not git log, not these documents.
- **What and why:** these documents. If an issue contradicts them, stop and ask; do not resolve it silently.
- **Load-bearing decisions:** [DECISIONS.md](DECISIONS.md), plus ADRs in [`docs/adr/`](adr/) (`NNNN-title.md`).
- **The approved UI:** [design/prototype/index.html](design/prototype/index.html), described in [DESIGN.md](DESIGN.md). The prototype runs on demo data; it is a reference for look and behaviour, not production code.

## Keeping these documents true

- A PR that changes architecture, data model, a screen's behaviour or a decision updates the matching document in the same PR.
- A new load-bearing decision gets a dated row in [DECISIONS.md](DECISIONS.md) (and an ADR when it needs more than a paragraph).
- Plans change: when a milestone's scope changes, update [ROADMAP.md](ROADMAP.md) and the GitHub milestone description together.
