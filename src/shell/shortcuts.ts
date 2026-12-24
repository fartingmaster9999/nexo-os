import { launch } from '@/system/launch';
import { switcherOrder } from '@/wm/core';
import { useWm, wmActions } from '@/wm/store';
import { shell, useShell } from './state';

export interface Shortcut {
  keys: string;
  /** Extra binding that only works in full screen, where the browser lets us have system keys. */
  fullscreenKeys?: string;
  label: string;
  group: 'Desktop' | 'Windows' | 'Workspaces';
  match: (e: KeyboardEvent) => boolean;
  run: (e: KeyboardEvent) => void;
}

const only = (e: KeyboardEvent, mods: string) =>
  e.ctrlKey === mods.includes('c') && e.altKey === mods.includes('a') && e.shiftKey === mods.includes('s') && e.metaKey === mods.includes('m');
const focused = (fn: (id: string) => void) => () => {
  const id = useWm.getState().focusedId;
  if (id) fn(id);
};
const snapKeys = (e: KeyboardEvent, key: string) => e.key === key && (only(e, 'as') || (only(e, 'm') && isImmersive()));
const workspaceBy = (delta: number) => () => wmActions.switchWorkspace(useWm.getState().workspace + delta);

function cycle(e: KeyboardEvent): void {
  const open = useShell.getState().switcher;
  const ids = open?.ids ?? switcherOrder(useWm.getState()).map((w) => w.id);
  if (!ids.length) return;
  const step = e.shiftKey ? -1 : 1;
  // The list starts at the current window, so the first press lands on the previous one.
  const index = ((open?.index ?? 0) + step + ids.length) % ids.length;
  shell.set({ switcher: { ids, index } });
}

/** One table drives both the key handler and the list in Settings, so they cannot drift apart. */
export const SHORTCUTS: Shortcut[] = [
  { group: 'Desktop', label: 'Activities and search', keys: 'Ctrl+Space', fullscreenKeys: 'Super', match: (e) => only(e, 'c') && e.code === 'Space', run: () => shell.toggleOverview() },
  { group: 'Desktop', label: 'Show all apps', keys: 'Ctrl+Shift+Space', match: (e) => only(e, 'cs') && e.code === 'Space', run: () => shell.toggleOverview('apps') },
  { group: 'Desktop', label: 'Open Terminal', keys: 'Ctrl+Alt+T', match: (e) => only(e, 'ca') && e.code === 'KeyT', run: () => launch('terminal') },
  { group: 'Windows', label: 'Switch windows (hold Alt)', keys: 'Alt+`', fullscreenKeys: 'Alt+Tab', match: (e) => e.altKey && !e.ctrlKey && !e.metaKey && (e.code === 'Backquote' || e.key === 'Tab'), run: cycle },
  { group: 'Windows', label: 'Close window', keys: 'Alt+Q', match: (e) => only(e, 'a') && e.code === 'KeyQ', run: focused((id) => void wmActions.close(id)) },
  { group: 'Windows', label: 'Maximize or restore', keys: 'Alt+Shift+↑', fullscreenKeys: 'Super+↑', match: (e) => snapKeys(e, 'ArrowUp'), run: focused(wmActions.toggleMaximize) },
  { group: 'Windows', label: 'Tile left', keys: 'Alt+Shift+←', fullscreenKeys: 'Super+←', match: (e) => snapKeys(e, 'ArrowLeft'), run: focused((id) => wmActions.snap(id, 'left')) },
  { group: 'Windows', label: 'Tile right', keys: 'Alt+Shift+→', fullscreenKeys: 'Super+→', match: (e) => snapKeys(e, 'ArrowRight'), run: focused((id) => wmActions.snap(id, 'right')) },
  { group: 'Windows', label: 'Minimize', keys: 'Alt+Shift+↓', fullscreenKeys: 'Super+↓', match: (e) => snapKeys(e, 'ArrowDown'), run: focused(wmActions.minimize) },
  { group: 'Workspaces', label: 'Previous workspace', keys: 'Ctrl+Alt+←', match: (e) => only(e, 'ca') && e.key === 'ArrowLeft', run: workspaceBy(-1) },
  { group: 'Workspaces', label: 'Next workspace', keys: 'Ctrl+Alt+→', match: (e) => only(e, 'ca') && e.key === 'ArrowRight', run: workspaceBy(1) },
  { group: 'Workspaces', label: 'Take window to previous', keys: 'Ctrl+Alt+Shift+←', match: (e) => only(e, 'cas') && e.key === 'ArrowLeft', run: focused((id) => wmActions.sendToWorkspace(id, useWm.getState().workspace - 1, true)) },
  { group: 'Workspaces', label: 'Take window to next', keys: 'Ctrl+Alt+Shift+→', match: (e) => only(e, 'cas') && e.key === 'ArrowRight', run: focused((id) => wmActions.sendToWorkspace(id, useWm.getState().workspace + 1, true)) },
];

let keysLocked = false;
/** Full screen with system keys captured, so Super and Alt+Tab belong to NexoOS. */
export const isImmersive = (): boolean => keysLocked && document.fullscreenElement !== null;

export async function toggleFullscreen(): Promise<void> {
  if (document.fullscreenElement) {
    await document.exitFullscreen();
    return;
  }
  await document.documentElement.requestFullscreen();
  const keyboard = (navigator as Navigator & { keyboard?: { lock?: (keys: string[]) => Promise<void> } }).keyboard;
  keysLocked = await (keyboard?.lock?.(['MetaLeft', 'MetaRight', 'AltLeft', 'Tab']).then(() => true, () => false) ?? false);
}

export function startShortcuts(): () => void {
  let superAlone = false;
  const down = (e: KeyboardEvent) => {
    superAlone = e.key === 'Meta' && isImmersive();
    if (useShell.getState().suspended || document.querySelector('.fixed > [role=dialog]')) return;
    const hit = SHORTCUTS.find((s) => s.match(e));
    if (hit) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat || hit.run === cycle) hit.run(e);
    } else if (e.key === 'Escape' && useShell.getState().switcher) {
      e.preventDefault();
      e.stopPropagation();
      shell.set({ switcher: null });
    }
  };
  const up = (e: KeyboardEvent) => {
    if (e.key === 'Alt') {
      const { switcher } = useShell.getState();
      if (!switcher) return;
      e.preventDefault();
      shell.set({ switcher: null });
      shell.closeOverview();
      wmActions.focus(switcher.ids[switcher.index]!);
    } else if (e.key === 'Meta' && superAlone) {
      shell.toggleOverview();
    }
  };
  const blur = () => {
    superAlone = false;
    shell.set({ switcher: null });
  };
  addEventListener('keydown', down, true);
  addEventListener('keyup', up, true);
  addEventListener('blur', blur);
  return () => {
    removeEventListener('keydown', down, true);
    removeEventListener('keyup', up, true);
    removeEventListener('blur', blur);
  };
}
