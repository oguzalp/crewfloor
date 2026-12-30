'use client';
import type { ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';
import { loadExtensions } from '@crewfloor/shared';
import { webExtensions } from '../../extension-registry';

/** What an extension shows (#17). Its page in Settings also offers the team of its API part. */
export type WebExtension = {
  /** The content of its `crewfloor-extension.json`. */
  manifest: unknown;
  icon: LucideIcon;
  /** Its page in Settings, under the name and description of the manifest. */
  settings?: ComponentType;
  /** A section of every project's settings, under the extension's name. */
  projectSettings?: ComponentType<{ project: { id: string; name: string; path: string } }>;
};

// Client code only: in a server component the parts of an extension are references, not values.
export const installedWebExtensions = loadExtensions(webExtensions);
