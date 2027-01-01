# Deploying Crewfloor on a domain

The hosted setup (#69) puts the **control plane** (web, API, worker) on a server behind HTTPS and keeps **runners** on the machines that hold the code and the API keys. PostgreSQL is a managed or self-hosted database you already run.

```
Internet ──443──▶ Easypanel's Traefik (TLS) ─▶ Caddy :80          (or, on a VM: Caddy :443 itself)
                    ├─ /api/*, /mcp ─▶ api:4310 ──▶ PostgreSQL (DATABASE_URL)
                    └─ /*           ─▶ web:3000      worker ──▶ same database
Runner (a teammate's machine) ──HTTPS──▶ /api/v1/runner/*   (outbound only, cf_run_ token)
```

`/mcp` has two uses: a browser that opens it gets the **Apps (MCP)** page from web, and agents outside Crewfloor reach the MCP endpoint of the API. If you replace Caddy with your own proxy, copy both rules from [`deploy/Caddyfile`](../deploy/Caddyfile).

**Easypanel is the reference host.** A plain VM uses the same compose file. Everything lives in [`deploy/`](../deploy):

| File                   | What it is                                                                   |
| ---------------------- | ---------------------------------------------------------------------------- |
| `compose.prod.yaml`    | Caddy, API, worker and web; no database, no published port                   |
| `compose.vm.yaml`      | Publishes Caddy on 80 and 443 for a plain VM                                 |
| `compose.coolify.yaml` | The same stack with paths relative to the repository root, for Coolify       |
| `Caddyfile`            | Routing and security headers                                                 |
| `prod.env.example`     | The five settings                                                            |
| `compose.smoke.yaml`   | Release smoke only: a throwaway PostgreSQL and Caddy on a loopback port      |
| `compose.demo.yaml`    | [Public demo](#public-demo): its own PostgreSQL and a simulator, for Coolify |

## What the hosted stack does differently

- `CREWFLOOR_HOSTED=true` (set by the compose file). Every run needs an agent, and somebody who pays: an **API-key connection**, or the Claude Code or Codex sign-in on the project's runner **for the runs its owner starts** ([your own sign-in](#your-own-claude-or-chatgpt-plan)). A launch without an agent is refused. So nobody spends another person's plan. **Settings → Back up now / Restore…** answer 409: back up with your database provider instead ([Backups](#backups)).
- No `RUNNER_TOKEN`: the control plane holds no runner credential. Runners register in **Settings → Runners**, each with its own token.
- Only Caddy is reachable. **Never publish the API's port**: it trusts a forwarded client address from any private-network peer, so a client that reaches it directly could pick its own address and dodge the sign-in rate limits.
- Caddy sends `Strict-Transport-Security`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin` and `X-Content-Type-Options: nosniff`, and keeps no access log, because invite tokens sit in request paths. Session cookies are `Secure` because `WEB_ORIGIN` is `https://$DOMAIN`.
- Migrations run when the API starts, all pending ones in one transaction under a lock. Rolling a migration back is refused in production.
- Run **one** API container: the sign-in rate limits live in its memory.

## Settings

Copy [`deploy/prod.env.example`](../deploy/prod.env.example):

| Setting                | Value                                                                                                                                                                                                                                                                                     |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DOMAIN`               | The host name, without `https://`, for example `crewfloor.example.com`                                                                                                                                                                                                                    |
| `SITE_ADDRESS`         | Easypanel: `:80`. Plain VM: the same host name as `DOMAIN`, so Caddy gets the certificate                                                                                                                                                                                                 |
| `DATABASE_URL`         | `postgres://user:password@host:5432/crewfloor?sslmode=verify-full` ([TLS](#database-tls))                                                                                                                                                                                                 |
| `APP_TOKEN`            | 24+ random characters (`openssl rand -base64 32`). It creates the first owner, once                                                                                                                                                                                                       |
| `CREWFLOOR_SECRET_KEY` | Optional. 32 random bytes, base64 (`openssl rand -base64 32`). Seals the secrets of tracker and schedule webhooks and notification webhooks; without it trackers are polled only and no schedule or notification webhook can be added. Keep it: a new key cannot open secrets already set |
| `CREWFLOOR_VERSION`    | The image tag to run, for example `0.4.0` ([Releasing images](#releasing-images))                                                                                                                                                                                                         |

### Database TLS

The API connects with postgres.js and the worker with pg-boss (node-postgres). They read `sslmode` differently. Checked on 2026-12-08 against a TLS-only PostgreSQL 17 with postgres 3.4.9, pg 8.23.0 and pg-boss 12.30.0:

| `sslmode`     | API (postgres.js)                         | Worker (pg-boss)                                           |
| ------------- | ----------------------------------------- | ---------------------------------------------------------- |
| `verify-full` | encrypted, certificate checked            | encrypted, certificate checked                             |
| `require`     | encrypted, **certificate not checked**    | encrypted, certificate checked, plus a deprecation warning |
| `no-verify`   | refused unless the certificate is trusted | encrypted, certificate not checked                         |

Use **`sslmode=verify-full`**: both processes then check the server's certificate, and both start only if it chains to a trusted CA. Providers with a public certificate, such as Neon, need nothing else (Neon itself was not tested here). A database with a private CA needs that CA in the containers, through `NODE_EXTRA_CA_CERTS` pointing at a mounted file. A self-hosted PostgreSQL on the same Docker network as the stack can go without TLS: leave `sslmode` out.

## Webhooks on a local install

A program on the same computer can start a schedule at `http://127.0.0.1:4311/api/v1/hooks/…` with no setup. For messages from the internet, publish that path and nothing else. With a [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/configuration/ingress) whose host name points to it, `config.yml` is:

```yaml
tunnel: <tunnel id>
credentials-file: /path/to/<tunnel id>.json
ingress:
  - hostname: hooks.example.com
    path: ^/api/v1/hooks/[A-Za-z0-9/_-]+$
    service: http://127.0.0.1:4311
  - service: http_status:404
```

Keep the end of the `path` rule as it is. A rule that only checks the start (`^/api/v1/hooks/`) also lets `/api/v1/hooks/../../../` through, which opens the rest of Crewfloor to the internet.

Check it before you use it: `cloudflared tunnel ingress validate`, then start the tunnel. Both of these must print 404:

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://hooks.example.com/
curl -s -o /dev/null -w '%{http_code}\n' --path-as-is https://hooks.example.com/api/v1/hooks/../health
```

Never publish the whole address: a quick tunnel (`cloudflared tunnel --url`) does that.

Then open **Webhook** on a schedule, **Messages from the internet**, and enter `https://hooks.example.com`. Every schedule's dialog then shows that address. The computer and Crewfloor must be running when a message comes; most services do not send it again later.

## Easypanel (reference)

1. **DNS:** point an `A` (and `AAAA`) record for your domain at the Easypanel server.
2. **Database:** create one, or use an existing PostgreSQL, and note its URL. For a PostgreSQL service in the same Easypanel project, use its internal host name and no `sslmode`.
3. **Service:** in a project, select **New Service → Compose → Git**:
   - Repository URL: `https://github.com/oguzalp/crewfloor`
   - Branch: the release tag you deploy, for example `v0.4.0`
   - Build Path: `/deploy`
   - Docker Compose File: `compose.prod.yaml`
4. **Environment:** paste your settings with `SITE_ADDRESS=:80`, and turn on **Create .env file**.
5. **Deploy.** Easypanel runs `docker compose up --build -d`, so it builds the images from that tag on the server (Next.js needs about 2 GB of memory to build). The images pushed to GHCR are not used here.
6. **Domains:** add your domain, select the `caddy` service, port `80`, HTTPS on. Traefik gets the certificate and passes the client's address on in `X-Forwarded-For`; Caddy trusts it because Traefik is on the private network. Check it once after you sign in: `SELECT ip FROM auth_sessions ORDER BY created_at DESC LIMIT 1` should show your own public address, not a `10.x` or `172.x` one.

If a CDN or tunnel sits in front of Traefik, configure Traefik to trust that hop's forwarded headers. Otherwise every client arrives with the tunnel's address and shares one sign-in rate limit.

## Coolify

Coolify runs Docker Compose from the application's **Base Directory** and refuses a build context outside it, so it uses `deploy/compose.coolify.yaml` (paths relative to the repository root) instead of `compose.prod.yaml`. Coolify also keeps no repository files on the host, so the Caddyfile is baked into a small image (`deploy/caddy.Dockerfile`) instead of being mounted.

1. **DNS:** an `A` record for your domain pointing at the server's public address. Ports 80 and 443 must reach the server.
2. **Database:** **+ New → Database → PostgreSQL** in the same project and environment, not public. Other containers reach it at `<database uuid>:5432` on Coolify's network.
3. **Application:** **+ New → Private Repository (with GitHub App)**, branch `main`, Build Pack **Docker Compose**, Base Directory `/`, Docker Compose Location `/deploy/compose.coolify.yaml`.
4. **Domain:** give `https://<your domain>:80` to the `caddy` service only. Coolify's Traefik terminates TLS.
5. **Network:** turn on **Connect to Predefined Network**, so the stack can reach the database.
6. **Environment:** `DOMAIN`, `SITE_ADDRESS=:80`, `DATABASE_URL=postgres://user:password@<database uuid>:5432/crewfloor` (no `sslmode` on the internal network), `APP_TOKEN`, `CREWFLOOR_SECRET_KEY`.
7. **Deploy.** Applications created through a GitHub App deploy on every push to the branch (**Advanced → Auto deploy**). Migrations run when the API starts.
8. **Backups:** the database's **Backups** tab, daily, with a copy off the server.

## Public demo

A read-only showcase with fictional data: `deploy/compose.demo.yaml`, built from the same images with `CREWFLOOR_DEMO=true`. It needs no provider key and never calls a model.

- **Visitors** are signed in as the shared `guest` account (role viewer) when they open the site; there is no sign-in screen. A banner says the data is simulated. The API refuses every write from a viewer in demo mode, sign-out excepted (`demoRefuses` in `apps/api/src/auth-routes.ts`), and **Settings → Account** lists only the visitor's own session.
- **The `demo` service** (`apps/api/src/demo/`) is the simulator. On start and every day at `DEMO_RESET_HOUR` (UTC) it drops and rebuilds the database, sets up an owner with a random password nobody keeps, creates `guest` through an invite, seeds a fictional team (`seed-data.ts`: ten agents, three projects, three goals, two budgets, two workflows, schedules, agent notes, and tasks with priorities, labels, dependencies and comments), plays a few days of history fast (runs, workflows with a review that sends work back, chats) and moves it back in time. Then it keeps the floor busy: about every four minutes it starts the next task that waits for nothing, the most urgent first; it answers permission requests after a while (one in five denied), accepts reviewed work and files new tasks. One plan stays open, so that visitors see a plan waiting for approval.
- **The fake runner** (`demo/runner.ts`) speaks the runner protocol with `RUNNER_TOKEN` and plays scripted events (`demo/scenarios.ts`): status, session, messages, tool calls, usage priced from the price book, a diff, sometimes an approval or a failure. What a run says and changes comes from its task's story (`demo/stories*.ts`), so a new task in `seed-data.ts` needs a story with the same title; `tests/demo.test.ts` checks this. Files, comments, test reports and suggested notes go through the platform tools, as a real agent's do. No file, repository or key is touched; the costs on screen are computed from invented token counts.
- **Safety:** the simulator refuses a database whose name does not contain `demo`, so a wrong `DATABASE_URL` cannot wipe a real workspace. The demo has its own database inside the stack; keep it apart from production.

**Coolify:** a separate application next to the production one (for example a `demo` environment in the same project), Docker Compose Location `/deploy/compose.demo.yaml`, the domain `https://<demo domain>:80` on the `caddy` service only. Environment: `DOMAIN`, `SITE_ADDRESS=:80`, `APP_TOKEN` and `RUNNER_TOKEN` (24+ random characters each, different), `DEMO_DB_PASSWORD`. Optional: `DEMO_RESET_HOUR` (default 3), `DEMO_SPEED` (default 1, real time), `DEMO_MAX_ACTIVE` (default 3 runs at a time). No backup is needed: the data is rebuilt every day.

## Plain VM

Docker with the compose plugin, ports 80 and 443 open, nothing else published.

```sh
git clone --branch v0.4.0 https://github.com/oguzalp/crewfloor && cd crewfloor/deploy
cp prod.env.example .env   # then edit: SITE_ADDRESS = DOMAIN
docker compose -f compose.prod.yaml -f compose.vm.yaml up -d
```

Compose pulls `ghcr.io/oguzalp/crewfloor-{api,worker,web}:$CREWFLOOR_VERSION`. When it cannot pull them, it builds them from the checkout.

## First owner and runners

1. Open `https://<your domain>`. The setup screen asks for `APP_TOKEN`, a username and a password. That account is the owner. Invite teammates in **Settings → Members**.
2. **Add a runner:** **Settings → Runners → Add runner**. Run the command it shows on the machine that should run agents; the dialog says when it is online ([details](USER_GUIDE.md#run-agents-on-other-machines)). You can also choose **Set up** on **This machine**, the runner that every installation starts with: it is the default already. The runner refuses a plain-HTTP address.
3. **Make it default** in the runner's row. The default runner does host-level work: tracker sync, connection tests, pasted keys.
4. **Revoke This machine** if you did not set it up. On a hosted stack it has no token of its own and never comes online.
5. **Connections:** give each agent an API-key connection. Its variable (for example `ANTHROPIC_API_KEY`) must be set in the `.env` of every runner that runs that agent's projects. Without a key, use [your own plan](#your-own-claude-or-chatgpt-plan).

Then connect a project on that runner and start a task: the run happens on the runner's machine.

**Runner tokens ([ADR 0002](adr/0002-runner-token-same-os-user.md), #14).** Agents run as the runner's operating-system user. Crewfloor denies agents' file tools and plain shell commands on the runner's `.env` and key file, but that guard is best effort: an agent with shell access can still read the runner's token. Real per-run isolation is #124. On a domain, a leaked token works from anywhere until it is revoked. Run each runner as a dedicated OS user or on its own VM. Do not make a machine that runs untrusted agents the default runner. Revoke a runner on any suspicion: its next request is refused.

## Your own Claude or ChatGPT plan

Each person can use their own plan instead of an API key, on a runner of their own (#272):

1. On the runner's machine, as the runner's user (`sudo -iu crewfloor` after the Linux command), sign in with `claude` or `codex login`. Crewfloor never sees, stores or passes on that sign-in.
2. In **Settings → Runners**, open the runner's menu, choose **Edit** and set **Claude Code and Codex sign-ins on this machine** to **Mine: for runs that I start**. Only you can switch on your own; an admin can switch it off.
3. Give the agent a Claude Code or Codex sign-in connection, or none.

A run may use the sign-ins only when the person who started it is the person they belong to. That covers the browser, chat, and your API tokens. Every step of a workflow belongs to the person who started the workflow, whoever answers its cards. What a schedule or a workflow's trigger starts belongs to the person who last switched it on; one from before this version has nobody, so switch it off and on once. A plan of the CEO belongs to the person who confirms it. Anyone else gets a refusal that says so. It is checked when a run is created and again when it starts.

- **Teams:** a seat in a Claude Team or ChatGPT Business plan is a person's own plan too. One sign-in for the whole team is not possible; use an API key for shared work.
- **One project, one runner:** a project's runs go to its runner, so its sign-in serves one person. Teammates need an API-key connection there.
- A new setup command made by another person switches the sign-in off, because the runner may then be on another machine.
- Plans have usage limits, and the providers' terms apply to you: see [Claude Code](https://code.claude.com/docs/en/legal-and-compliance) and [Codex](https://learn.chatgpt.com/docs/auth). OpenAI recommends an API key for automation.

## Backups

Settings backup and restore are off when hosted. Back up the database itself:

- **Neon:** point-in-time restore is on by default. Pick a retention window that fits.
- **Self-hosted PostgreSQL:** a nightly dump kept off the server, for example from cron:
  ```sh
  pg_dump --format=custom "$DATABASE_URL" > "crewfloor-$(date +%F).dump"
  ```
  Restore it into an empty database with `pg_restore --no-owner --dbname "$DATABASE_URL" <file>`. libpq tools (`pg_dump`, `psql`) need `sslrootcert=system` added to a `verify-full` URL to use the system CAs.

Take a backup, or note the restore point, before every upgrade.

## Upgrade

1. Back up ([Backups](#backups)).
2. Easypanel: change the Branch to the new tag and **Deploy**. VM: `git checkout <new tag>`, set `CREWFLOOR_VERSION`, then `docker compose -f compose.prod.yaml -f compose.vm.yaml up -d`.
3. The API applies pending migrations when it starts. Caddy waits until the API reports healthy.
4. Runners that were set up with the command update themselves as soon as they have no run in progress. Update a runner that was set up by hand from its checkout, and restart it.

## Rollback

Down migrations are refused in production. To roll back, restore the backup taken before the upgrade, then deploy the previous tag. Data written after the backup is lost.

## Releasing images

Publishing a GitHub release with a tag such as `v0.4.0` starts it. If a run fails, or a tag has no images yet, use **Actions → Images → Run workflow** with the version, such as `0.4.0`. Until it is done, `crewfloor update` builds the images on the user's machine. On a new package's first push, set each of the three packages to **Public** (package page → **Package settings**), or nobody else can pull them. The workflow ([`images.yml`](../.github/workflows/images.yml)):

1. checks out the tag and builds the `api`, `worker` and `web` images, for amd64 and arm64, each on its own machine (steps 1 to 4 run on both);
2. scans them with Trivy and stops on any **CRITICAL** finding. The images ship dev dependencies (they run through `tsx`), so a CRITICAL there can block a release until the dependency is bumped;
3. starts `compose.prod.yaml` with `compose.smoke.yaml` (a throwaway PostgreSQL), runs [`scripts/smoke-prod.mjs`](../scripts/smoke-prod.mjs), recreates every container on the same database and runs it again with `--upgraded`;
4. pushes the three images to GHCR as `0.4.0-amd64` and `0.4.0-arm64`;
5. joins them under `0.4.0` once both have passed.

The smoke script checks, through Caddy: health, the security headers, first-owner setup, a `Secure` session cookie, a runner registering and coming online with its `cf_run_` token, that this token cannot read `/state`, a project being created, and that a launch without a connection is refused. With `--upgraded` it also checks that the owner, earlier runners and projects survived. It creates a runner and a project each time, so run it against a staging stack, not production:

```sh
APP_TOKEN=... CREWFLOOR_TEST_USER=owner CREWFLOOR_TEST_PASSWORD=... node scripts/smoke-prod.mjs https://staging.example.com
```
