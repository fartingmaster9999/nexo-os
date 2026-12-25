import type { AppArgs, WindowState } from '@/wm/core';
import { MAX_WORKSPACES } from '@/wm/core';
import { isSnapZone, type Split } from '@/wm/geometry';
import { useWm, wmActions } from '@/wm/store';
import { launch } from './launch';
import { storage, useSettings } from './settings';

const KEY = 'nexo.session';
export type SavedWindow = Pick<WindowState, 'appId' | 'args' | 'rect' | 'snap' | 'minimized' | 'workspace' | 'onTop'>;

export function isSaved(value: unknown): value is SavedWindow {
  const w = value as Partial<SavedWindow> | null;
  return typeof w?.appId === 'string' && Number.isInteger(w.workspace) && w.workspace! >= 0 && w.workspace! < MAX_WORKSPACES
    && !!w.rect && [w.rect.x, w.rect.y, w.rect.width, w.rect.height].every(Number.isFinite) && w.rect.width > 0 && w.rect.height > 0
    && (w.snap == null || isSnapZone(w.snap)) && [w.minimized, w.onTop].every((v) => v === undefined || typeof v === 'boolean')
    && (w.args == null || (typeof w.args === 'object' && Object.values(w.args).every((v) => ['string', 'number', 'boolean'].includes(typeof v))));
}

export const toSaved = ({ appId, args, rect, snap, minimized, workspace, onTop }: WindowState): SavedWindow => ({ appId, args, rect, snap, minimized, workspace, onTop });

/** Reopen last session's windows. The session belongs to no tab in particular: the last one to change its windows decides it. Returns how many came back. */
export function restoreSession(): number {
  if (!useSettings.getState().restoreSession) return 0;
  try {
    const saved = JSON.parse(storage.get(KEY) ?? '{}') as { windows?: unknown[]; workspace?: number; splits?: Record<string, Split> };
    const windows = (saved.windows ?? []).filter(isSaved).slice(0, 24);
    for (const { appId, args, ...restore } of windows) launch(appId, (args ?? {}) as AppArgs, restore);
    for (const [n, split] of Object.entries(saved.splits ?? {})) if (Number.isFinite(split?.x) && Number.isFinite(split.y)) wmActions.split(Number(n), split);
    wmActions.switchWorkspace(saved.workspace ?? 0);
    return windows.length;
  } catch {
    return 0;
  }
}

export function startSessionSaver(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(timer);
    const s = useWm.getState();
    const windows = s.order.map((id) => s.windows[id]!).filter((w) => !w.closing).map(toSaved);
    storage.set(KEY, JSON.stringify({ windows, workspace: s.workspace, splits: s.splits }));
  };
  const unsubscribe = useWm.subscribe(() => {
    clearTimeout(timer);
    timer = setTimeout(save, 400);
  });
  addEventListener('pagehide', save);
  return () => {
    clearTimeout(timer);
    unsubscribe();
    removeEventListener('pagehide', save);
  };
}
