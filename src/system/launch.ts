import { appsFor, getApp } from '@/apps/registry';
import { errorText } from '@/fs/errors';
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

/** Open a file or folder with the app registered for it. */
export async function openPath(path: string): Promise<void> {
  try {
    const entry = await vfs().stat(path);
    if (entry.kind === 'directory') {
      launch('files', { path });
      return;
    }
    const [app] = appsFor(entry.mime);
    if (app) launch(app.id, { path });
    else {
      notify({
        title: `No app can open “${basename(path)}”`, body: 'You can still download it to your computer from Files.',
        tone: 'error', appId: 'files',
      });
    }
  } catch (error) {
    notify({ title: 'Could not open file', body: errorText(error), tone: 'error', appId: 'files' });
  }
}
