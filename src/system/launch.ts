import { appsFor, getApp } from '@/apps/registry';
import { FsError, errorText } from '@/fs/errors';
import { basename } from '@/fs/path';
import { shell } from '@/shell/state';
import type { AppArgs, OpenSpec } from '@/wm/core';
import { useWm, wmActions } from '@/wm/store';
import { vfs } from './filesystem';
import { notify } from './notifications';

let sequence = 0;

export function launch(appId: string, args: AppArgs = {}, restore?: OpenSpec['restore']): string | null {
  const app = getApp(appId);
  if (!app) return null;
  shell.closeOverview();
  const key = app.uniqueBy;
  const existing = Object.values(useWm.getState().windows).find((w) =>
    w.appId === appId && !w.closing && (app.singleton || (key && args[key] !== undefined && w.args[key] === args[key])));
  if (existing) {
    if (Object.keys(args).length) wmActions.setArgs(existing.id, { ...existing.args, ...args });
    wmActions.focus(existing.id);
    return existing.id;
  }
  const id = `${appId}-${Date.now().toString(36)}-${++sequence}`;
  wmActions.open({ id, appId, title: app.name, size: app.size, minSize: app.minSize, args, restore, now: Date.now() });
  return id;
}

/** Open a file or folder with the app registered for it. Throws if that is not possible. */
export async function openEntry(path: string): Promise<void> {
  const entry = await vfs().stat(path);
  const app = entry.kind === 'directory' ? 'files' : appsFor(entry.mime)[0]?.id;
  if (!app) throw new Error('No app here can open this kind of file. You can still download it to your computer from Files.');
  launch(app, { path });
}
/** The same, telling the user if it fails. */
export const openPath = (path: string): Promise<void> => openEntry(path).catch((error: unknown) => {
  notify({ title: `Could not open “${basename(path) || '/'}”`, body: error instanceof FsError ? error.reason : errorText(error), tone: 'error', appId: 'files' });
});
