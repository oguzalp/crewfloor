import { z } from 'zod';

/** #17: raised when an extension point changes in a way that breaks extensions written for it. */
export const EXTENSION_API_VERSION = 1;

/** An extension's `crewfloor-extension.json`. */
export const extensionManifestSchema = z
  .object({
    /** Names its folder, its routes and, with `_` for `-`, its database schema. */
    id: z
      .string()
      .max(40)
      .regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, 'Use lower-case words joined by single dashes'),
    name: z.string().trim().min(1).max(60),
    version: z.string().regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/, 'Use a version like 1.2.0'),
    description: z.string().trim().max(300).default(''),
    apiVersion: z.number().int().positive(),
    /** #269: programs its runner part needs; the runner's setup lists them with how to get them. */
    tools: z
      .array(
        z
          .object({
            command: z.string().regex(/^[\w.-]{1,40}$/, 'Use the name of a program'),
            name: z.string().trim().min(1).max(60),
            install: z.string().trim().min(1).max(300),
          })
          .strict(),
      )
      .max(10)
      .optional(),
  })
  .strict();
export type ExtensionManifest = z.infer<typeof extensionManifestSchema>;

/**
 * The extensions of a registry list with their manifests checked. Throws with the extension's name,
 * so an app with a damaged or incompatible one stops at start instead of running without it.
 */
export function loadExtensions<T extends { manifest: unknown }>(list: readonly T[]) {
  const seen = new Set<string>();
  return list.map((entry) => {
    const parsed = extensionManifestSchema.safeParse(entry.manifest);
    if (!parsed.success) {
      const id = (entry.manifest as { id?: unknown } | null)?.id;
      const why = parsed.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ');
      throw new Error(`Extension ${typeof id === 'string' ? id : '(no id)'}: ${why}`);
    }
    const manifest = parsed.data;
    if (manifest.apiVersion !== EXTENSION_API_VERSION)
      throw new Error(
        `Extension ${manifest.id} ${manifest.version} is written for extension API ${manifest.apiVersion}; this Crewfloor has ${EXTENSION_API_VERSION}`,
      );
    if (seen.has(manifest.id)) throw new Error(`Extension ${manifest.id} is registered twice`);
    seen.add(manifest.id);
    return { ...entry, manifest };
  });
}
