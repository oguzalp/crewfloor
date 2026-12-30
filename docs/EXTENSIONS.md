# Extensions

An extension adds a feature to Crewfloor without changing its files (#17). It is a package in `extensions/<id>`, **built in** with the apps and **trusted** like the rest of the code: it runs with the API's database access and has no sandbox. Add only extensions whose code you trust. The reasons are in [ADR 0003](adr/0003-extensions-are-built-in.md).

This is the first of three parts: the API and the database. Run start, runner commands and screens follow in #17.

## Write one

```
extensions/example-notes/
  package.json                 name, "type": "module", its own license and dependencies
  crewfloor-extension.json     the manifest
  api.ts                       exports an ApiExtension
  migrations/0001_notes.up.sql
```

[`tests/fixtures/example-extension`](../tests/fixtures/example-extension) is a complete one that the tests run.

**Manifest.** `id` (lower-case words joined by dashes), `name`, `version`, `description` and `apiVersion`, now `1`. The app does not start with a damaged manifest or another `apiVersion`, and says which extension it is.

**API.** Import from `@crewfloor/api/extension` and `@crewfloor/shared` only; lint refuses the apps' own files, which can change at any time. List `@crewfloor/api` and `@crewfloor/shared` as `workspace:*` dependencies. `routes` is an Express router served under `/api/v1/extensions/<id>`:

- Every route needs a sign-in. Reads need a viewer, writes an admin, and writes land in the audit log.
- A personal API token with `read` can read them, so never answer with a secret. No token can write.
- Errors thrown in a route are answered and redacted like core's.

**Database.** `migrations` is the absolute path of a folder with `NNNN_name.up.sql` files. They run at start, after core's, in the extension's own schema: `ext_example_notes` for `example-notes`. Inside the files an unqualified name is created there and found there first, then in core's `public`. In queries write the schema out. Foreign keys into core tables are fine; give them `ON DELETE CASCADE` so that core can still delete its rows. A failing file stops the start and leaves the database as it was.

## Add one to a build

1. Put it in `extensions/<id>` and run `pnpm install`, which adds it to `pnpm-lock.yaml`. Commit both: the Docker build refuses a package that the lockfile does not know.
2. Add it to the list in `apps/api/src/extension-registry.ts`: `import { exampleExtension } from '../../../extensions/example-notes/api.js'`.
3. Build and start Crewfloor. `GET /api/v1/extensions` lists it.

## Remove one

Take it out of the registry and delete its folder. Its data stays. To delete that too, take a backup and run `DROP SCHEMA ext_example_notes CASCADE` in the database.

Backups hold every extension's data. A restore replaces it with what the backup has: after restoring a backup from before the extension was added, it starts empty.
