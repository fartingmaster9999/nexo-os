import { FsError, errorText, toFsError } from '@/fs/errors';
import { basename, dirname, isInside, join } from '@/fs/path';
import { ask } from '@/ui/dialog';
import { create as createStore } from 'zustand';
import type { FsEntry } from '@/fs/types';
import { vfs } from './filesystem';
import { flash, notify } from './notifications';
import { moveStep, record, redo, restoreStep, together, trashStep, undo, type Step } from './undo';

/** File operations shared by Files and the desktop, so both behave identically. */

export const useClipboard = createStore<{ paths: string[]; mode: 'copy' | 'cut' }>(() => ({ paths: [], mode: 'copy' }));

const report = (title: string) => (error: unknown) => {
  notify({ title, body: errorText(error), tone: 'error', appId: 'files' });
};

const items = (paths: string[]): string => (paths.length === 1 ? `“${basename(paths[0]!)}”` : `${paths.length} items`);

/** Undo or redo the last file operation, and say what it was. */
export async function reverseFiles(direction: 'undo' | 'redo'): Promise<void> {
  try {
    const label = await (direction === 'undo' ? undo : redo)('file');
    flash(label ? `${direction === 'undo' ? 'Undid' : 'Did again'}: ${label}` : `Nothing to ${direction}`);
  } catch (error) {
    report(`Could not ${direction}`)(error);
  }
}
const undoable = (label: string, steps: Step[], say?: string): void => {
  if (!steps.length) return;
  record(label, together(steps));
  if (say) flash(say, { label: 'Undo', run: () => void reverseFiles('undo') });
};

/** Resolves to where the items are now. */
export async function transfer(paths: string[], dir: string, mode: 'copy' | 'move'): Promise<string[]> {
  const steps: Step[] = [];
  const done: string[] = [];
  for (const path of paths) {
    if (mode === 'move' && dirname(path) === dir) continue;
    try {
      if (path === dir || isInside(dir, path)) throw new FsError('EINVAL', basename(path), 'A folder cannot go inside itself');
      const target = join(dir, await vfs().freeName(dir, basename(path)));
      await (mode === 'copy' ? vfs().copy(path, target) : vfs().move(path, target));
      const { id } = await vfs().stat(target);
      steps.push(mode === 'copy' ? trashStep(id, target) : moveStep(id, target, path));
      done.push(target);
    } catch (error) {
      report(`Could not ${mode} “${basename(path)}”`)(error);
    }
  }
  undoable(`${mode === 'copy' ? 'Copy' : 'Move'} ${items(done)}`, steps);
  return done;
}

export async function paste(dir: string): Promise<void> {
  const { paths, mode } = useClipboard.getState();
  await transfer(paths, dir, mode === 'cut' ? 'move' : 'copy');
  if (mode === 'cut') useClipboard.setState({ paths: [] });
}

export async function moveToTrash(paths: string[]): Promise<void> {
  const steps: Step[] = [];
  const done: string[] = [];
  for (const path of paths) {
    try {
      const { id } = await vfs().stat(path);
      steps.push(restoreStep(id, await vfs().trash(path)));
      done.push(path);
    } catch (error) {
      report(`Could not move “${basename(path)}” to the trash`)(error);
    }
  }
  undoable(`Move ${items(done)} to the trash`, steps, `Moved ${items(done)} to the trash`);
}

export async function restoreFromTrash(entries: Pick<FsEntry, 'path' | 'name' | 'id'>[]): Promise<void> {
  const steps: Step[] = [];
  const done: string[] = [];
  for (const { path, name, id } of entries) {
    try {
      const to = await vfs().restore(path);
      steps.push(trashStep(id, to));
      done.push(to);
    } catch (error) {
      report(`Could not restore “${name}”`)(error);
    }
  }
  undoable(`Restore ${items(done)}`, steps);
}

/** Rename in place. Throws, so that whoever asked can show why. */
export async function rename(path: string, name: string): Promise<string> {
  if (name.includes('/')) throw new FsError('EINVAL', name, 'Names cannot contain “/”.');
  const to = join(dirname(path), name);
  const { id } = await vfs().stat(path);
  await vfs().move(path, to);
  if (to !== path) undoable(`Rename “${basename(path)}”`, [moveStep(id, to, path)]);
  return to;
}

/** Make a file or folder. Throws, like `rename`. */
export async function create(dir: string, name: string, kind: 'file' | 'directory', text = ''): Promise<string> {
  // Checked here because joining would quietly turn "a/b" into a nested path.
  if (name.includes('/')) throw new FsError('EINVAL', name, 'Names cannot contain “/”.');
  const path = join(dir, name);
  await (kind === 'directory' ? vfs().mkdir(path) : vfs().writeText(path, text, { exclusive: true }));
  undoable(`Create “${name}”`, [trashStep((await vfs().stat(path)).id, path)]);
  return path;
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
    submit: (name) => friendly(name, async () => { made = await create(dir, name, kind); }),
  });
  return made;
}

export async function renameEntry(scope: string, path: string): Promise<void> {
  await ask(scope, {
    title: `Rename “${basename(path)}”`, confirm: 'Rename', input: { label: 'New name', value: basename(path), selectStem: true },
    submit: (name) => friendly(name, async () => { await rename(path, name); }),
  });
}

/** Import files from the host computer. Folders arrive as unreadable entries and are reported. */
export async function importFiles(files: Iterable<File>, dir: string): Promise<void> {
  const steps: Step[] = [];
  const done: string[] = [];
  for (const file of files) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const path = join(dir, await vfs().freeName(dir, file.name));
      await vfs().writeBytes(path, bytes, { exclusive: true });
      steps.push(trashStep((await vfs().stat(path)).id, path));
      done.push(path);
    } catch (error) {
      report(`Could not import “${file.name}”`)(error);
    }
  }
  undoable(`Import ${items(done)}`, steps);
  if (done.length) notify({ title: `Imported ${done.length} file${done.length === 1 ? '' : 's'}`, body: `Into ${basename(dir) || '/'}`, appId: 'files', action: { label: 'Show', do: ['file.open', { path: dir }] } });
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
