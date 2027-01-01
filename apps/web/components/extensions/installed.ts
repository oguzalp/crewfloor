'use client';
import type { ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';
import { loadExtensions } from '@crewfloor/shared';
import { webExtensions } from '../../extension-registry';

/** A project as an extension's screens get it. */
export type ExtensionProject = { id: string; name: string; path: string };
type Request = (path: string, body?: unknown, method?: string) => Promise<any>;

/** What an extension shows (#17). Its page in Settings also offers the team of its API part. */
export type WebExtension = {
  /** The content of its `crewfloor-extension.json`. */
  manifest: unknown;
  icon: LucideIcon;
  /** Its page in Settings, under the name and description of the manifest. */
  settings?: ComponentType;
  /** A section of a project's settings, under the extension's name. */
  projectSettings?: ComponentType<{ project: ExtensionProject }>;
  /**
   * Whether a project uses the extension. When it does not, its settings show one button that
   * opens the section instead. Without this, every project shows the section.
   */
  usesProject?: (project: ExtensionProject, request: Request) => Promise<boolean>;
};

// Client code only: in a server component the parts of an extension are references, not values.
export const installedWebExtensions = loadExtensions(webExtensions);
