# Extensions

An extension adds a feature to Crewfloor without changing its files (#17). It is a package in `extensions/<id>`, **built in** with the apps and **trusted** like the rest of the code: it runs with the API's database access and has no sandbox. Add only extensions whose code you trust. The reasons are in [ADR 0003](adr/0003-extensions-are-built-in.md).

## Write one

```
extensions/example-notes/
  package.json                 name, "type": "module", its own license and dependencies
  crewfloor-extension.json     the manifest
  api.ts                       exports an ApiExtension
  runner.ts                    exports a RunnerExtension, if it does something on the host
  web.tsx                      exports a WebExtension, if it has screens
  team.json                    a team file, if it brings agents
  migrations/0001_notes.up.sql
```

[`tests/fixtures/example-extension`](../tests/fixtures/example-extension) is a complete one that the tests run.

**Manifest.** `id` (lower-case words joined by dashes), `name`, `version`, `description` and `apiVersion`, now `1`. `tools` is optional: up to 10 programs its runner part needs, each with `command`, `name` and `install`, the command that adds it. The setup of a runner lists them as ready or missing. The app does not start with a damaged manifest or another `apiVersion`, and says which extension it is.

**API.** Import from `@crewfloor/api/extension`, `@crewfloor/runner/extension`, `@crewfloor/web/extension` and `@crewfloor/shared` only; lint refuses the apps' own files, which can change at any time. List the ones you use (`@crewfloor/api`, `@crewfloor/runner`, `@crewfloor/web`, `@crewfloor/shared`) as `workspace:*` dependencies. `routes` is an Express router served under `/api/v1/extensions/<id>`:

- Every route needs a sign-in. Reads need a viewer, writes an admin, and writes land in the audit log.
- A personal API token with `read` can read them, so never answer with a secret. No token can write.
- Errors thrown in a route are answered and redacted like core's.

**Database.** `migrations` is the absolute path of a folder with `NNNN_name.up.sql` files. They run at start, after core's, in the extension's own schema: `ext_example_notes` for `example-notes`. Inside the files an unqualified name is created there and found there first, then in core's `public`. In queries write the schema out. Foreign keys into core tables are fine; give them `ON DELETE CASCADE` so that core can still delete its rows. A failing file stops the start and leaves the database as it was.

**Before a run starts.** `beforeRun(tx, run)` is asked when a queued run is about to launch, after Crewfloor's own limits and before its budget. It returns one of:

- nothing, to change nothing;
- `{ hold: 'why' }`: the run stays queued, shows the reason, and is asked about again at the next tick;
- `{ refuse: 'why' }`: the run ends as failed with the reason;
- `{ env, instructions, deny }`: variables for the agent's process, text after its instructions, and never-allow command rules such as `sf org delete:*`. `deny` wins over the agent's own allow rules.

Ask only the database: every queued run waits for the answer, so no network calls. If it throws, that run is held with the error and the others start. `env` is stored with the launch command and reaches the agent, so never put a secret in it. Variables and rules are given again on every launch, also when a run is continued.

**Runner.** A `RunnerExtension` from `@crewfloor/runner/extension` runs on the host with the runner's rights:

- `scan` runs at start and about every 10 minutes, on every runner.
- `commands` answer `sendRunnerCommand('<id>', '<name>', payload)` from the API part. The payload is stored, so no secrets. A command is never run twice, also not after a crash.
- `report(path, body)` posts to the API part's `runnerRoutes`, under `/api/v1/runner/extensions/<id>/<path>`. Only runners can call these; `callingRunner(req)` says which one. A path has letters, digits, `-` and `_`.
- `projectTarget(folder)` checks a new project's folder against `PROJECT_ROOTS` and says whether it is there already; `folderExists(target)` is the error for that.
- `exec` runs a program without a shell. An error thrown shows in the runner's errors with the extension's name.

**Screens.** `web.tsx` starts with `'use client'` and exports a `WebExtension`: the manifest, a `lucide-react` icon and up to two components.

- `settings` is its page at `/settings/ext-<id>`, listed under **Extensions**. The page exists also without it.
- `projectSettings` is a section in a project's settings; it gets the `project`.
- `usesProject(project, request)` says whether a project uses the extension. Where it does not, the settings show one button, **Use <name> in this project**, which opens the section. Without it, every project shows the section.

`@crewfloor/web/extension` has the app's own buttons, fields and dialogs, the team import (`ImportTeamDialog`), and `useWorkspace()`: `request(path, body, method)` calls the API and `act(work, message)` runs a change and shows its error or message. Tailwind reads `extensions/`, so any class works. An extension with screens needs `react`, `lucide-react` and, for the type check, `@types/react` as dependencies of its own.

**Team.** `team` is the content of a [team file](ARCHITECTURE.md) as **Export team** makes it. The extension's page offers to import it, through the same preview. After a new version of the extension, **Update skills** there takes the newer text for the skills you tick: agents stay as they are, the replaced text stays in the skill's versions, and a skill of the same name that did not come with the team is left alone. Keep the team's `name` the same between versions, because imported skills are recognised by it. `/extensions/<id>/team` is taken by this.

## Add one to a build

1. Put it in `extensions/<id>` and run `pnpm install`, which adds it to `pnpm-lock.yaml`. Commit both: the Docker build refuses a package that the lockfile does not know.
2. Add it to the list in `apps/api/src/extension-registry.ts`: `import { exampleExtension } from '../../../extensions/example-notes/api.js'`.
   Do the same with its runner part in `apps/runner/src/extension-registry.ts` and its web part in `apps/web/extension-registry.ts`.
3. Build and start Crewfloor. `GET /api/v1/extensions` lists it.

### Try the example

In a copy of the repository, put `tests/fixtures/example-extension` in `extensions/example-notes` with a `package.json`, add its three parts to the registries, and run `EXAMPLE_EXTENSION=1 pnpm test:e2e tests/browser/extensions.spec.ts`. Without the variable that spec is skipped.

## Remove one

Take it out of the registry and delete its folder. Its data stays. To delete that too, take a backup and run `DROP SCHEMA ext_example_notes CASCADE` in the database.

Backups hold every extension's data. A restore replaces it with what the backup has: after restoring a backup from before the extension was added, it starts empty.
