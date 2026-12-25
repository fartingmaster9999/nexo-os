import { useCallback, useEffect, useRef, useState } from 'react';
import { toFsError, type FsError } from '@/fs/errors';
import { IndexedDbDriver } from '@/fs/idb-driver';
import { MemoryDriver } from '@/fs/memory-driver';
import { DESKTOP, HOME, TRASH, dirname, isInside } from '@/fs/path';
import type { FsDriver, FsEntry, TreeEntry } from '@/fs/types';
import { VirtualFileSystem } from '@/fs/vfs';
import { useSettings } from './settings';

let instance: VirtualFileSystem | null = null;

/** The mounted filesystem. Only valid after `mountFilesystem` resolves, which boot guarantees. */
export function vfs(): VirtualFileSystem {
  if (!instance) throw new Error('Filesystem is not mounted yet');
  return instance;
}

const WELCOME = `# Welcome to NexoOS

This is a desktop that lives entirely in your browser. There is no server and
no virtual machine behind it: files you create are stored on this device.

## Try this first

  - Press Ctrl+Space for Activities, then just start typing.
    It finds apps, files and the text inside them, and it runs commands:
    type "tile", "night" or "12 * 7".
  - Drag a window to a screen edge to tile it, then drag the line between two.
  - Select a file and press Space to look inside without opening it.
  - Open Terminal and run "help". It works on these same files.
  - Drop files from your computer into Files to import them.

## Mistakes are cheap

  - Ctrl+Z in Files or on the desktop takes back moves, renames and deletions.
  - Right-click a file for its version history.

## Good to know

  - Clearing this site's browser data erases your NexoOS files.
    Settings > Storage can ask the browser to keep them, or export a backup.
  - The terminal is a simulated shell. It cannot run real programs.
`;

const text = (value: string) => new TextEncoder().encode(value);
const SEED: TreeEntry[] = [
  ...[DESKTOP, `${HOME}/Documents`, `${HOME}/Documents/Notes`, `${HOME}/Downloads`, `${HOME}/Pictures`, TRASH, '/etc', '/tmp'].map((path) => ({ path, data: null })),
  { path: `${DESKTOP}/Welcome.md`, data: text(WELCOME) },
  { path: `${HOME}/Documents/Notes/First note.md`, data: text('First note\n\nNotes are plain Markdown files in Documents/Notes, so every app can read them.\n') },
  { path: '/etc/os-release', data: text(`NAME="NexoOS"\nVERSION="${__NEXO_VERSION__}"\nID=nexoos\nPRETTY_NAME="NexoOS ${__NEXO_VERSION__}"\nVARIANT="Browser-native"\n`) },
];

export async function mountFilesystem(): Promise<{ firstRun: boolean; persistent: boolean }> {
  let driver: FsDriver;
  try {
    driver = await IndexedDbDriver.open();
  } catch (error) {
    // Private windows and locked-down browsers can refuse IndexedDB. Run volatile, and say so.
    console.warn('IndexedDB unavailable; files will not persist.', error);
    driver = new MemoryDriver();
  }
  const fs = new VirtualFileSystem(driver);
  const firstRun = await fs.init(SEED);
  fs.history = useSettings.getState().fileHistory;
  useSettings.subscribe((s) => { fs.history = s.fileHistory; });
  instance = fs;
  return { firstRun, persistent: driver.persistent };
}

export interface DirectoryState {
  entries: FsEntry[];
  error: FsError | null;
  loading: boolean;
  reload: () => void;
}

/** Live directory listing. Re-reads when the folder, or anything above it, changes in any tab. */
export function useDirectory(path: string): DirectoryState {
  /** One listing at a time: changes that arrive during one share a single repeat after it. */
  const work = useRef({ busy: false, again: false });
  const [state, setState] = useState<{ path: string; entries: FsEntry[]; error: FsError | null; loading: boolean }>(
    { path, entries: [], error: null, loading: true });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let stale = false;
    const now = { busy: true, again: false };
    work.current = now;
    vfs().list(path).then(
      (entries) => { if (!stale) setState({ path, entries, error: null, loading: false }); },
      (error) => { if (!stale) setState({ path, entries: [], error: toFsError(error, path), loading: false }); },
    ).finally(() => {
      now.busy = false;
      if (now.again && !stale) reload();
    });
    return () => { stale = true; };
  }, [path, tick, reload]);

  useEffect(() => vfs().watch(({ paths }) => {
    if (!paths.some((c) => c === path || dirname(c) === path || isInside(path, c))) return;
    if (work.current.busy) work.current.again = true;
    else reload();
  }), [path, reload]);

  // Never show the previous folder's contents under the new folder's name.
  const fresh = state.path === path;
  return { entries: fresh ? state.entries : [], error: fresh ? state.error : null, loading: !fresh || state.loading, reload };
}
