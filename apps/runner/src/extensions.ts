import { loadExtensions } from '@crewfloor/shared';
import { runnerExtensions } from './extension-registry.js';

export type RunnerExtensionContext = {
  /** Posts to the extension's `runnerRoutes` in the API and returns the answer. */
  report: (path: string, body: object) => Promise<unknown>;
};
/** What an extension does on the host (#17). It is trusted code with the runner's own rights. */
export type RunnerExtension = {
  /** The content of its `crewfloor-extension.json`. */
  manifest: unknown;
  /** Answers `sendRunnerCommand(id, name, payload)`. A command is never run twice. */
  commands?: Record<string, (payload: unknown, context: RunnerExtensionContext) => Promise<void>>;
  /** Runs at start and about every 10 minutes, on every runner. */
  scan?: (context: RunnerExtensionContext) => Promise<void>;
};
type Api = (endpoint: string, body?: unknown) => Promise<unknown>;

// Loaded with the runner, so a damaged or incompatible extension stops it at start.
const installed = loadExtensions(runnerExtensions);
const contextFor = (id: string, api: Api): RunnerExtensionContext => ({
  report: (path, body) => api(`extensions/${id}/${path}`, body),
});

/** Runs an `extension.<id>.<name>` command; the runner reports an error it throws. */
export async function runExtensionCommand(command: { type: string; payload: unknown }, api: Api) {
  const [, id, ...rest] = command.type.split('.');
  const name = rest.join('.');
  const extension = installed.find((x) => x.manifest.id === id);
  if (!extension) throw new Error(`Extension ${id} is not part of this runner`);
  const handlers = extension.commands ?? {};
  if (!Object.hasOwn(handlers, name)) throw new Error(`Extension ${id} has no command ${name}`);
  await named(extension.manifest.name, () => handlers[name](command.payload, contextFor(id, api)));
}

/** The periodic scans, one function each, so one that fails does not stop the others. */
export const scanExtensions = (api: Api) =>
  installed.flatMap(({ manifest, scan }) =>
    scan ? [() => named(manifest.name, () => scan(contextFor(manifest.id, api)))] : [],
  );

async function named(name: string, work: () => Promise<void>) {
  try {
    await work();
  } catch (e) {
    throw new Error(`${name}: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
}
