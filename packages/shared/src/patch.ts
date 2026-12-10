import { z } from 'zod';

type WithoutDefault<S> =
  S extends z.ZodDefault<infer I> ? I : S extends z.ZodPrefault<infer I> ? I : S;
type PatchShape<T extends z.ZodRawShape> = { [K in keyof T]: z.ZodOptional<WithoutDefault<T[K]>> };

const withoutDefault = (field: z.ZodType): z.ZodType => {
  if (!(field instanceof z.ZodDefault || field instanceof z.ZodPrefault)) return field;
  // A refinement on a defaulted field sits on the wrapper; carry it over to the inner schema.
  const checks = (field._zod.def.checks ?? []) as z.core.$ZodCheck<unknown>[];
  const inner = field.unwrap() as z.ZodType;
  return checks.length ? inner.check(...checks) : inner;
};

/**
 * `schema.partial()` for PATCH bodies. zod 4's `.partial()` still fills `.default()` values for
 * absent keys, so a patch of one field would reset every defaulted field; this drops the defaults
 * first. Unknown-key handling (`.strict()`, `.passthrough()`) is kept.
 */
export function patchSchema<T extends z.ZodRawShape, C extends z.core.$ZodObjectConfig>(
  schema: z.ZodObject<T, C>,
): z.ZodObject<PatchShape<T>, C> {
  const shape = Object.fromEntries(
    Object.entries(schema.shape).map(([key, field]) => [key, withoutDefault(field as z.ZodType)]),
  );
  return schema.extend(shape).partial() as unknown as z.ZodObject<PatchShape<T>, C>;
}
