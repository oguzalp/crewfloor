import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  agentFieldsSchema,
  LOCAL_TASK_SOURCE_ID,
  patchSchema,
  taskSourcePatchSchema,
} from '../packages/shared/src/index';

describe('patchSchema (#307)', () => {
  const schema = z
    .object({
      name: z.string(),
      enabled: z.boolean().default(true),
      tags: z
        .array(z.string())
        .default([])
        .refine((x) => x.length <= 1, 'At most one tag'),
      limit: z.number().prefault(5),
    })
    .strict();

  it('leaves absent keys absent instead of filling defaults', () => {
    expect(patchSchema(schema).parse({ name: 'x' })).toEqual({ name: 'x' });
    expect(patchSchema(schema).parse({})).toEqual({});
  });

  it('keeps refinements on defaulted fields and the unknown-key mode', () => {
    expect(patchSchema(schema).safeParse({ tags: ['a', 'b'] }).error?.issues[0].message).toBe(
      'At most one tag',
    );
    expect(patchSchema(schema).safeParse({ other: 1 }).success).toBe(false);
  });

  it('does not reset defaulted agent fields on a one-field patch', () => {
    expect(patchSchema(agentFieldsSchema).parse({ name: 'Renamed' })).toEqual({ name: 'Renamed' });
  });
});

describe('ids', () => {
  it('accepts the seeded local task source id, which is not an RFC 9562 UUID', () => {
    expect(taskSourcePatchSchema.safeParse({ connectionId: LOCAL_TASK_SOURCE_ID }).success).toBe(
      true,
    );
  });
});
