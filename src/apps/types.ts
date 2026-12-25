import type { ComponentType } from 'react';
import type { PartName } from '@/lib/parts';
import type { AppArgs } from '@/wm/core';
import type { Size } from '@/wm/geometry';

export interface AppProps {
  args: AppArgs;
}

/** Everything the shell knows about an app without downloading it. */
export interface AppManifest {
  id: string;
  name: string;
  description: string;
  keywords: string[];
  icon: ComponentType<{ size?: number; className?: string }>;
  size: Size;
  minSize: Size;
  /** At most one window; launching again focuses it. */
  singleton?: boolean;
  /** Launching with the same value for this argument focuses the existing window. */
  uniqueBy?: string;
  /** Hidden from the launcher; reached by opening a file. */
  hidden?: boolean;
  /** File kinds this app opens, as MIME types or prefixes ending in "/". First match wins. */
  opens?: string[];
  /** Parts of the desktop, from src/lib/parts.ts, that have to be loaded before this app is shown. */
  needs?: PartName[];
  /** Code-split entry point. Vite gives each one its own content-hashed bundle. */
  load: () => Promise<{ default: ComponentType<AppProps> }>;
}
