import type { AppArgs, WindowState } from '@/wm/core';
import { useWm, wmActions } from '@/wm/store';
import { launch } from './launch';
import { storage, useSettings } from './settings';

const KEY = 'nexo.session';
type Saved = Pick<WindowState, 'appId' | 'args' | 'rect' | 'snap' | 'minimized' | 'workspace' | 'onTop'>;

function isSaved(value: unknown): value is Saved {
  const w = value as Partial<Saved> | null;
  return typeof w?.appId === 'string' && typeof w.workspace === 'number' && !!w.rect
    && [w.rect.x, w.rect.y, w.rect.width, w.rect.height].every(Number.isFinite);
}

/** Reopen last session's windows. Returns how many came back. */
export function restoreSession(): number {
  if (!useSettings.getState().restoreSession) return 0;
  try {
    const saved = JSON.parse(storage.get(KEY) ?? '{}') as { windows?: unknown[]; workspace?: number };
    const windows = (saved.windows ?? []).filter(isSaved).slice(0, 24);
    for (const { appId, args, ...restore } of windows) launch(appId, (args ?? {}) as AppArgs, restore);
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
    const windows: Saved[] = s.order.map((id) => s.windows[id]!).filter((w) => !w.closing)
      .map(({ appId, args, rect, snap, minimized, workspace, onTop }) => ({ appId, args, rect, snap, minimized, workspace, onTop }));
    storage.set(KEY, JSON.stringify({ windows, workspace: s.workspace }));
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
