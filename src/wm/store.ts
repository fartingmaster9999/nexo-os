import { create } from 'zustand';
import * as core from './core';
import type { AppArgs, OpenSpec, WmState } from './core';
import type { Rect, SnapZone, Split } from './geometry';

/** Live window-manager state. All rules live in `core.ts`; this binds them to a store. */
export const useWm = create<WmState>(() => core.initialWm);

const run = (fn: (s: WmState) => WmState) => useWm.setState(fn);
const CLOSE_ANIMATION = 150;

/** Resolves false to keep the window open, for example when there are unsaved changes. */
type CloseGuard = () => boolean | Promise<boolean>;
const guards = new Map<string, CloseGuard>();
const asking = new Set<string>();
/** What "show desktop" last hid. */
let hidden: string[] = [];
/** Windows closed since startup, newest last, for reopening. */
export const recentlyClosed: core.WindowState[] = [];

export const wmActions = {
  open: (spec: OpenSpec) => run((s) => core.openWindow(s, spec)),
  focus: (id: string) => run((s) => core.focusWindow(s, id)),
  blur: () => run(core.blurAll),
  minimize: (id: string) => run((s) => core.minimizeWindow(s, id)),
  toggleMaximize: (id: string) => run((s) => core.toggleMaximize(s, id)),
  snap: (id: string, zone: SnapZone | null) => run((s) => core.setSnap(s, id, zone)),
  move: (id: string, rect: Rect) => run((s) => core.moveWindow(s, id, rect)),
  resize: (id: string, rect: Rect) => run((s) => core.resizeWindow(s, id, rect)),
  setTitle: (id: string, title: string) => run((s) => core.setTitle(s, id, title)),
  setArgs: (id: string, args: AppArgs) => run((s) => core.setArgs(s, id, args)),
  split: (workspace: number, change: Partial<Split>) => run((s) => core.setSplit(s, workspace, change)),
  tileAll: () => run(core.tileAll),
  toggleDesktop: () => run((s) => {
    const showing = core.windowsOn(s, s.workspace).filter((w) => !w.minimized);
    const next = core.toggleDesktop(s, hidden);
    hidden = showing.map((w) => w.id);
    return next;
  }),
  putBack: (places: Record<string, core.Placing>, splits: Record<number, Split | undefined>) => run((s) => core.putBack(s, places, splits)),
  toggleOnTop: (id: string) => run((s) => core.toggleOnTop(s, id)),
  setArea: (area: Rect, compact: boolean) => run((s) => core.setArea(s, area, compact)),
  switchWorkspace: (n: number) => run((s) => core.switchWorkspace(s, n)),
  sendToWorkspace: (id: string, n: number, follow = false) => run((s) => core.sendToWorkspace(s, id, n, follow)),

  setGuard(id: string, guard: CloseGuard | null) {
    if (guard) guards.set(id, guard);
    else guards.delete(id);
  },
  hasGuards: () => guards.size > 0,
  isGuarded: (id: string) => guards.has(id),

  /** Close politely: an app holding unsaved work may veto. Resolves true once closing. */
  async close(id: string): Promise<boolean> {
    const window = useWm.getState().windows[id];
    if (!window || window.closing || asking.has(id)) return false;
    const guard = guards.get(id);
    if (guard) {
      asking.add(id);
      try {
        wmActions.focus(id);
        if (!(await guard())) return false;
      } finally {
        asking.delete(id);
      }
    }
    guards.delete(id);
    recentlyClosed.push(useWm.getState().windows[id] ?? window);
    if (recentlyClosed.length > 10) recentlyClosed.shift();
    run((s) => core.beginClose(s, id));
    setTimeout(() => run((s) => core.removeWindow(s, id)), CLOSE_ANIMATION);
    return true;
  },
};

export const useFocusedWindow = () => useWm((s) => (s.focusedId ? s.windows[s.focusedId] : undefined));
