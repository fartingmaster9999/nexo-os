import { FsError, errorText, toFsError } from '@/fs/errors';
import { basename, dirname, isInside, join } from '@/fs/path';
import { ask } from '@/ui/dialog';
import { create } from 'zustand';
import { vfs } from './filesystem';
import { notify } from './notifications';

/** File operations shared by Files and the desktop, so both behave identically. */

export const useClipboard = create<{ paths: string[]; mode: 'copy' | 'cut' }>(() => ({ paths: [], mode: 'copy' }));

const report = (title: string) => (error: unknown) => {
  notify({ title, body: errorText(error), tone: 'error', appId: 'files' });
};

export async function transfer(paths: string[], dir: string, mode: 'copy' | 'move'): Promise<void> {
  for (const path of paths) {
    if (mode === 'move' && dirname(path) === dir) continue;
    try {
      if (path === dir || isInside(dir, path)) throw new FsError('EINVAL', basename(path), 'A folder cannot go inside itself');
      const target = join(dir, await vfs().freeName(dir, basename(path)));
      await (mode === 'copy' ? vfs().copy(path, target) : vfs().move(path, target));
    } catch (error) {
      report(`Could not ${mode} “${basename(path)}”`)(error);
    }
  }
}

export async function paste(dir: string): Promise<void> {
  const { paths, mode } = useClipboard.getState();
  await transfer(paths, dir, mode === 'cut' ? 'move' : 'copy');
  if (mode === 'cut') useClipboard.setState({ paths: [] });
}

export async function moveToTrash(paths: string[]): Promise<void> {
  for (const path of paths) await vfs().trash(path).catch(report(`Could not move “${basename(path)}” to the trash`));
}

const friendly = async (name: string, work: () => Promise<void>) => {
  try {
    await work();
  } catch (error) {
    const e = toFsError(error);
    throw new Error(e.code === 'EEXIST' ? `“${name}” already exists here.` : e.reason);
  }
};

export async function createEntry(scope: string, dir: string, kind: 'file' | 'directory'): Promise<string | null> {
  const folder = kind === 'directory';
  let made: string | null = null;
  await ask(scope, {
    title: folder ? 'New folder' : 'New file', confirm: 'Create',
    input: { label: 'Name', value: await vfs().freeName(dir, folder ? 'New folder' : 'Untitled.txt'), selectStem: !folder },
    submit: (name) => friendly(name, async () => {
      // Checked here because joining would quietly turn "a/b" into a nested path.
      if (name.includes('/')) throw new FsError('EINVAL', name, 'Names cannot contain “/”.');
      const path = join(dir, name);
      await (folder ? vfs().mkdir(path) : vfs().writeText(path, '', { exclusive: true }));
      made = path;
    }),
  });
  return made;
}

export async function renameEntry(scope: string, path: string): Promise<void> {
  await ask(scope, {
    title: `Rename “${basename(path)}”`, confirm: 'Rename', input: { label: 'New name', value: basename(path), selectStem: true },
    submit: (name) => friendly(name, async () => {
      if (name.includes('/')) throw new FsError('EINVAL', name, 'Names cannot contain “/”.');
      await vfs().move(path, join(dirname(path), name));
    }),
  });
}

/** Import files from the host computer. Folders arrive as unreadable entries and are reported. */
export async function importFiles(files: Iterable<File>, dir: string): Promise<void> {
  let count = 0;
  for (const file of files) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await vfs().writeBytes(join(dir, await vfs().freeName(dir, file.name)), bytes, { exclusive: true });
      count++;
    } catch (error) {
      report(`Could not import “${file.name}”`)(error);
    }
  }
  if (count) notify({ title: `Imported ${count} file${count === 1 ? '' : 's'}`, body: `Into ${basename(dir) || '/'}`, appId: 'files' });
}

export function downloadBytes(name: string, bytes: Uint8Array, type = 'application/octet-stream'): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function downloadEntry(path: string): Promise<void> {
  await vfs().readBytes(path).then((bytes) => downloadBytes(basename(path), bytes)).catch(report('Could not download file'));
}
