# REST API

Crewfloor's web app talks to a JSON REST API under `/api/v1`. You can call the same API from scripts, CI jobs and other tools. This page covers authentication, conventions and examples; the full reference for every endpoint is the OpenAPI document.

- **Reference:** [`docs/openapi.json`](openapi.json) (OpenAPI 3.1), also served by a running instance at `GET /api/v1/openapi.json` (no sign-in needed). Open it in [Swagger Editor](https://editor.swagger.io), [Scalar](https://scalar.com) or import it into Postman or Bruno.
- **Agents (Claude Code, Codex, Cursor):** use the MCP endpoint instead; see [USER_GUIDE.md](USER_GUIDE.md) › _Use Crewfloor from outside agents_.

## Base URL

| Where                                      | Base URL                       |
| ------------------------------------------ | ------------------------------ |
| Local install (`pnpm start:local`, Docker) | `http://localhost:4310/api/v1` |
| Through the web app (dev server)           | `http://localhost:4311/api/v1` |
| Hosted (Caddy / Coolify)                   | `https://<your-domain>/api/v1` |

The local API port is published on `127.0.0.1` only, so it is reachable from the same computer.

## Authentication

### Personal API token (recommended for scripts)

1. Open **Settings → API tokens**, select **Create token**, give it a name and pick its scopes.
2. Copy the token (`cf_pat_…`). It is shown once; Crewfloor stores only its SHA-256 hash.
3. Send it as a bearer token:

```bash
export CREWFLOOR_TOKEN=cf_pat_...
curl -H "Authorization: Bearer $CREWFLOOR_TOKEN" http://localhost:4310/api/v1/state
```

A token acts as the member who created it, limited by its **scopes** and by that member's **role**:

| Scope              | Allows                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------- |
| `read`             | Every `GET` your role may make (snapshot, tasks, runs, agents, goals, the event stream)       |
| `tasks:write`      | Create, update, comment on, archive and delete tasks; task dependencies; goals                |
| `runs:write`       | Start, continue, retry, cancel and archive runs; start and cancel workflow instances; batches |
| `approvals:decide` | Allow or deny approvals (`POST /approvals/{id}`)                                              |

Some requests are **never** allowed with a token, whatever its scopes: sign-in and sessions (`/auth/*`), token management (`/api-tokens`), members and invites, the audit log, backup and restore. Configuration writes (agents, connections, skills, settings, trackers, projects, schedules, workflow definitions, the kill switch, the doctor, conversations and the CEO planner) are also browser-only for now. Each operation in the reference shows `x-token-scope` (the scope it needs, or `never`) and `x-required-role` (the lowest role that may call it).

- A token of a **viewer** keeps only `read`.
- A missing, unknown, expired or revoked token gets **401** with `WWW-Authenticate: Bearer`. A scope or role that does not allow the request gets **403**.
- Each token may make **120 calls a minute**, counted across the REST API and `/mcp`. The next call gets **429** with `Retry-After` (seconds).
- Every write made with a token is recorded in the audit log (**Settings → Audit log**) as "via token _name_".
- When a request carries a token, any session cookie on it is ignored. Token requests need no `Origin` header.

### Browser session

The web app signs in with `POST /auth/login` and keeps an HttpOnly `cf_session` cookie. Writes with the cookie must come from the app's own origin (`Origin` header), so the cookie is not meant for scripts. Use a token instead.

## Conventions

- **JSON** in and out (`Content-Type: application/json`). IDs are UUIDs. Times are ISO 8601 in UTC.
- **Success codes:** `200` for reads and updates, `201` when something was created, `202` when a command was queued for the runner (for example _Sync now_ or _Discover skills_).
- **Errors** have one shape:

  ```json
  {
    "error": "Title is required",
    "issues": [{ "path": ["title"], "message": "Title is required" }]
  }
  ```

  `issues` is present for validation errors. Codes: `400` invalid input, `401` not signed in, `403` not allowed, `404` not found, `409` conflict (for example a name already in use), `429` rate limited, `500` database error.

- **Idempotency:** `POST /runs`, `POST /runs/{id}/continue`, `POST /runs/{id}/retry`, `POST /conversations` and `POST /conversations/{id}/messages` require an `Idempotency-Key: <uuid>` header. Repeating a request with the same key returns the first result instead of starting work twice. Never retry an uncertain run with a new key.
- **Listing:** there is no `GET /tasks`. `GET /state` returns the office snapshot (projects, tasks, recent runs, approvals, agents and settings) that the web app loads. `GET /runs-page?cursor=&limit=` pages through older runs.
- **Live updates:** `GET /events` is a server-sent event stream. Resume with the `Last-Event-ID` header or `?after=<cursor>`; `?tail=50` starts 50 events back.

## Examples

Create a task, then start a run on it:

```bash
API=http://localhost:4310/api/v1
AUTH="Authorization: Bearer $CREWFLOOR_TOKEN"

TASK=$(curl -s -X POST "$API/tasks" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"title":"Fix the login redirect","description":"Users land on /404 after sign-in."}' | jq -r .id)

PROJECT=$(curl -s "$API/state" -H "$AUTH" | jq -r '.projects[0].id')

curl -s -X POST "$API/runs" -H "$AUTH" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $(uuidgen)" \
  -d "{\"projectId\":\"$PROJECT\",\"taskId\":\"$TASK\",\"provider\":\"claude\",\"prompt\":\"Fix the login redirect\"}"
```

Move a task to review and comment on it:

```bash
curl -s -X PATCH "$API/tasks/$TASK" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"status":"review"}'
curl -s -X POST "$API/tasks/$TASK/comments" -H "$AUTH" -H 'Content-Type: application/json' \
  -d "{\"id\":\"$(uuidgen)\",\"body\":\"Ready for review.\"}"
```

Answer a pending approval (needs `approvals:decide`):

```bash
curl -s -X POST "$API/approvals/$APPROVAL" -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"decision":"allow"}'
```

Follow live events:

```bash
curl -N "$API/events?tail=20" -H "$AUTH"
```

## Keeping the reference current

`apps/api/src/openapi.ts` lists every route with its summary and the zod schema it validates. `tests/openapi.test.ts` fails when a route is added without an entry there, or when `docs/openapi.json` is stale; regenerate it with `pnpm api:docs`. `tests/token-scopes.test.ts` fails until a new route has an expected token scope.
