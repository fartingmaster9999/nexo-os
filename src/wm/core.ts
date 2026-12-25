import { EVEN, clamp, fitInside, keepReachable, placeWindow, snapRect, tileZones, type Rect, type Size, type SnapZone, type Split } from './geometry';

/** JSON-safe launch arguments, so a session can be saved and restored. */
export type AppArgs = Record<string, string | number | boolean | undefined>;

export interface WindowState {
  id: string;
  appId: string;
  title: string;
  /** Free-floating geometry. Preserved while snapped, so restoring is lossless. */
  rect: Rect;
  snap: SnapZone | null;
  minimized: boolean;
  closing: boolean;
  onTop: boolean;
  workspace: number;
  minSize: Size;
  args: AppArgs;
  openedAt: number;
}

export interface WmState {
  windows: Record<string, WindowState>;
  /** Stacking and focus history, back to front. */
  order: string[];
  focusedId: string | null;
  workspace: number;
  workspaceCount: number;
  area: Rect;
  /** Where tiled windows meet, on each workspace where that is not the middle. */
  splits: Record<number, Split>;
  /** Small screens: every window fills the work area and cannot float. */
  compact: boolean;
}

export const MAX_WORKSPACES = 6;

export const initialWm: WmState = {
  windows: {}, order: [], focusedId: null, workspace: 0, workspaceCount: 2, splits: {},
  area: { x: 0, y: 0, width: 1280, height: 720 }, compact: false,
};

export interface OpenSpec {
  id: string;
  appId: string;
  title: string;
  size: Size;
  minSize: Size;
  args?: AppArgs;
  now: number;
  restore?: Partial<Pick<WindowState, 'rect' | 'snap' | 'minimized' | 'workspace' | 'onTop'>>;
}

export const effectiveRect = (s: Pick<WmState, 'area' | 'compact' | 'splits'>, w: Pick<WindowState, 'rect' | 'snap' | 'workspace'>): Rect =>
  s.compact ? s.area : w.snap ? snapRect(w.snap, s.area, s.splits[w.workspace]) : w.rect;

/** Windows on one workspace, back to front. Always-on-top windows sort last. */
export function windowsOn(s: Pick<WmState, 'windows' | 'order'>, workspace: number): WindowState[] {
  const list = s.order.map((id) => s.windows[id]!).filter((w) => w.workspace === workspace && !w.closing);
  return [...list.filter((w) => !w.onTop), ...list.filter((w) => w.onTop)];
}

const patch = (s: WmState, id: string, change: Partial<WindowState>): WmState =>
  s.windows[id] ? { ...s, windows: { ...s.windows, [id]: { ...s.windows[id], ...change } } } : s;

/** Focus the front-most visible window on the current workspace. */
const refocus = (s: WmState): WmState => ({
  ...s,
  focusedId: windowsOn(s, s.workspace).filter((w) => !w.minimized).at(-1)?.id ?? null,
});

/** GNOME-style dynamic workspaces: always one empty one at the end, and never fewer than two. */
function balance(s: WmState): WmState {
  const highest = Math.max(-1, ...Object.values(s.windows).filter((w) => !w.closing).map((w) => w.workspace));
  const count = Math.min(MAX_WORKSPACES, Math.max(2, highest + 2, s.workspace + 1));
  return count === s.workspaceCount ? s : { ...s, workspaceCount: count };
}

export function openWindow(s: WmState, spec: OpenSpec): WmState {
  const workspace = Math.min(spec.restore?.workspace ?? s.workspace, MAX_WORKSPACES - 1);
  const siblings = windowsOn(s, workspace).filter((w) => !w.minimized).map((w) => w.rect);
  const rect = spec.restore?.rect ? fitInside(spec.restore.rect, s.area) : placeWindow(spec.size, s.area, siblings);
  const window: WindowState = {
    id: spec.id, appId: spec.appId, title: spec.title, rect, workspace,
    snap: spec.restore?.snap ?? null, minimized: spec.restore?.minimized ?? false, onTop: spec.restore?.onTop ?? false,
    closing: false, minSize: spec.minSize, args: spec.args ?? {}, openedAt: spec.now,
  };
  const next = { ...s, windows: { ...s.windows, [spec.id]: window }, order: [...s.order, spec.id] };
  return balance(refocus(next));
}

/** Raise, un-minimize and focus, switching workspace when needed. */
export function focusWindow(s: WmState, id: string): WmState {
  const w = s.windows[id];
  if (!w || w.closing) return s;
  if (s.focusedId === id && s.order.at(-1) === id && !w.minimized && w.workspace === s.workspace) return s;
  const raised = { ...s, order: [...s.order.filter((x) => x !== id), id], focusedId: id, workspace: w.workspace };
  return balance(w.minimized ? patch(raised, id, { minimized: false }) : raised);
}

export const blurAll = (s: WmState): WmState => (s.focusedId ? { ...s, focusedId: null } : s);

export const minimizeWindow = (s: WmState, id: string): WmState => {
  const next = patch(s, id, { minimized: true });
  return s.focusedId === id ? refocus(next) : next;
};

/** Mark as closing so the frame can animate out; `removeWindow` finishes the job. */
export const beginClose = (s: WmState, id: string): WmState =>
  s.windows[id] ? balance(refocus(patch(s, id, { closing: true }))) : s;

export function removeWindow(s: WmState, id: string): WmState {
  if (!s.windows[id]) return s;
  const { [id]: _gone, ...windows } = s.windows;
  const next = evenOut({ ...s, windows, order: s.order.filter((x) => x !== id) });
  return balance(s.focusedId === id ? refocus(next) : next);
}

/** Windows sharing a workspace's tiles, other than the one that fills it. */
const tiled = (s: WmState, workspace: number) => windowsOn(s, workspace).filter((w) => w.snap && w.snap !== 'maximized');

/** Back to the middle once nothing is tiled there, so a new pair starts even. */
function evenOut(s: WmState): WmState {
  const stale = Object.keys(s.splits).filter((n) => !tiled(s, Number(n)).length);
  return stale.length ? { ...s, splits: Object.fromEntries(Object.entries(s.splits).filter(([n]) => !stale.includes(n))) } : s;
}

export const setSnap = (s: WmState, id: string, snap: SnapZone | null): WmState => evenOut(patch(s, id, { snap }));

/** Move the line between tiled windows, leaving every window there at least its smallest size. */
export function setSplit(s: WmState, workspace: number, change: Partial<Split>): WmState {
  const list = tiled(s, workspace).filter((w) => !w.minimized);
  const most = (side: string, size: 'width' | 'height') => Math.max(160, ...list.filter((w) => w.snap!.includes(side)).map((w) => w.minSize[size]));
  const limit = (at: number, first: string, second: string, size: 'width' | 'height') => {
    const [low, high] = [most(first, size) / s.area[size], 1 - most(second, size) / s.area[size]];
    return low > high ? 0.5 : clamp(at, low, high);
  };
  const now = s.splits[workspace] ?? EVEN;
  const next = { x: limit(change.x ?? now.x, 'left', 'right', 'width'), y: limit(change.y ?? now.y, 'top', 'bottom', 'height') };
  return next.x === now.x && next.y === now.y ? s : { ...s, splits: { ...s.splits, [workspace]: next } };
}

/** Lay out the front four windows of a workspace so that all of them show, the front one first. */
export function tileAll(s: WmState): WmState {
  const list = windowsOn(s, s.workspace).filter((w) => !w.minimized).reverse().slice(0, 4);
  const zones = tileZones(list.length);
  return list.reduce((next, w, i) => patch(next, w.id, { snap: zones[i]! }), { ...s, splits: { ...s.splits, [s.workspace]: EVEN } });
}

/** Show the desktop, or bring back what that hid if nothing has been opened since. */
export function toggleDesktop(s: WmState, hidden: readonly string[]): WmState {
  const showing = windowsOn(s, s.workspace).filter((w) => !w.minimized);
  const ids = showing.length ? showing.map((w) => w.id) : hidden;
  return refocus(ids.reduce((next, id) => patch(next, id, { minimized: showing.length > 0 }), s));
}

export const toggleMaximize = (s: WmState, id: string): WmState =>
  setSnap(s, id, s.windows[id]?.snap === 'maximized' ? null : 'maximized');

export const moveWindow = (s: WmState, id: string, rect: Rect): WmState =>
  evenOut(patch(s, id, { rect: keepReachable(rect, s.area), snap: null }));

export const resizeWindow = (s: WmState, id: string, rect: Rect): WmState => evenOut(patch(s, id, { rect, snap: null }));

export const setTitle = (s: WmState, id: string, title: string): WmState =>
  s.windows[id]?.title === title ? s : patch(s, id, { title });

export const setArgs = (s: WmState, id: string, args: AppArgs): WmState => patch(s, id, { args });

export const toggleOnTop = (s: WmState, id: string): WmState => patch(s, id, { onTop: !s.windows[id]?.onTop });

export function switchWorkspace(s: WmState, workspace: number): WmState {
  if (!Number.isInteger(workspace)) return s;
  const target = Math.max(0, Math.min(workspace, s.workspaceCount - 1));
  return target === s.workspace ? s : balance(refocus({ ...s, workspace: target }));
}

/** Send a window to another workspace, optionally going along with it. */
export function sendToWorkspace(s: WmState, id: string, workspace: number, follow = false): WmState {
  if (!Number.isInteger(workspace) || workspace < 0 || workspace >= MAX_WORKSPACES || !s.windows[id]) return s;
  const moved = balance(patch(s, id, { workspace }));
  return follow ? focusWindow(moved, id) : balance(refocus(moved));
}

/** The parts of a window that arranging changes. */
export type Placing = Pick<WindowState, 'rect' | 'snap' | 'minimized' | 'workspace'>;
export const placing = ({ rect, snap, minimized, workspace }: WindowState): Placing => ({ rect, snap, minimized, workspace });

/** Put some windows, and the lines between tiles on some workspaces, back as they were. */
export function putBack(s: WmState, places: Record<string, Placing>, splits: Record<number, Split | undefined>): WmState {
  const next = Object.entries(places).reduce((all, [id, place]) => patch(all, id, place), s);
  const lines = Object.entries({ ...s.splits, ...splits }).filter((e): e is [string, Split] => e[1] !== undefined);
  return balance(refocus(evenOut({ ...next, splits: Object.fromEntries(lines) })));
}

/** Viewport or dock changed: re-fit floating windows so none is stranded off-screen. */
export function setArea(s: WmState, area: Rect, compact: boolean): WmState {
  const same = Object.keys(area).every((k) => area[k as keyof Rect] === s.area[k as keyof Rect]);
  if (same && compact === s.compact) return s;
  // Compact mode ignores floating geometry, so leave it alone and it survives a phone-size detour.
  const windows = compact
    ? s.windows
    : Object.fromEntries(Object.entries(s.windows).map(([id, w]) => [id, { ...w, rect: keepReachable(fitSize(w.rect, area), area) }]));
  return { ...s, area, compact, windows };
}

const fitSize = (rect: Rect, area: Rect): Rect => ({
  ...rect, width: Math.min(rect.width, area.width), height: Math.min(rect.height, area.height),
});

/** Most recently used first: the order the window switcher steps through. */
export const switcherOrder = (s: WmState): WindowState[] =>
  s.order.map((id) => s.windows[id]!).filter((w) => !w.closing).reverse();
