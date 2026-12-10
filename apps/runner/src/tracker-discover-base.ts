import { z } from 'zod';
import { DISCOVER_LIMIT, type DiscoveredItem, type TrackerQuery } from '@crewfloor/shared';

/** Shared by the provider listings; kept apart so they do not import each other. */
export type Query = Extract<TrackerQuery, { op: 'discover' }>;
export type Found = { items: DiscoveredItem[]; more?: boolean };
export type Get = <S extends z.ZodTypeAny>(
  url: string,
  schema: S,
  body?: unknown,
) => Promise<z.infer<S>>;
export const PAGES = DISCOVER_LIMIT / 100;

export const item = (id: string, name = id, extra?: DiscoveredItem['extra']): DiscoveredItem => ({
  id: id.slice(0, 200),
  name: name.slice(0, 200),
  ...(extra ? { extra } : {}),
});

export const named = z.object({ name: z.string() });
