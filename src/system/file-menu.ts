import { ClipboardCopy, Copy, Download, Eye, FolderOpen, History, Image, PencilLine, Scissors, SquareTerminal, Trash2 } from 'lucide-react';
import { appsFor } from '@/apps/registry';
import { isImageMime } from '@/fs/mime';
import type { FsEntry } from '@/fs/types';
import type { MenuItem } from '@/ui/menu';
import { downloadEntry, moveToTrash, renameEntry, transfer, useClipboard } from './file-actions';
import { dirname } from '@/fs/path';
import { launch, openPath } from './launch';
import { showHistory, showQuickLook } from './quick-look';
import { updateSettings } from './settings';

/** The context menu for files, identical on the desktop and in Files. */
export function fileMenu(scope: string, entries: FsEntry[], open: (e: FsEntry) => void = (e) => void openPath(e.path)): (MenuItem | false)[] {
  const paths = entries.map((e) => e.path);
  const one = entries.length === 1 ? entries[0] : undefined;
  const file = one?.kind === 'file' ? one : undefined;
  const others = file ? appsFor(file.mime).slice(1) : [];
  return [
    { label: 'Open', icon: FolderOpen, run: () => entries.forEach(open) },
    { label: 'Quick Look', icon: Eye, hint: 'Space', run: () => showQuickLook(entries) },
    ...others.map((app) => ({ label: `Open with ${app.name}`, run: () => void launch(app.id, { path: file!.path }) })),
    one?.kind === 'directory' && { label: 'Open in new window', run: () => void launch('files', { path: one.path }) },
    one?.kind === 'directory' && { label: 'Open in Terminal', icon: SquareTerminal, run: () => void launch('terminal', { cwd: one.path }) },
    'separator',
    { label: 'Cut', icon: Scissors, hint: 'Ctrl+X', run: () => useClipboard.setState({ paths, mode: 'cut' }) },
    { label: 'Copy', icon: ClipboardCopy, hint: 'Ctrl+C', run: () => useClipboard.setState({ paths, mode: 'copy' }) },
    { label: 'Duplicate', icon: Copy, run: () => void transfer(paths, dirname(paths[0]!), 'copy') },
    'separator',
    !!one && { label: 'Rename…', icon: PencilLine, hint: 'F2', run: () => void renameEntry(scope, one.path) },
    !!file && isImageMime(file.mime) && { label: 'Set as wallpaper', icon: Image, run: () => updateSettings({ wallpaper: `file:${file.path}` }) },
    !!file && { label: 'Version history…', icon: History, run: () => showHistory(file.path) },
    !!file && { label: 'Download to computer', icon: Download, run: () => void downloadEntry(file.path) },
    'separator',
    { label: 'Move to trash', icon: Trash2, hint: 'Del', danger: true, run: () => void moveToTrash(paths) },
  ];
}
