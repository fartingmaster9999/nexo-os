import { useWm, wmActions } from '@/wm/store';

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

/** Reload, once every window with unsaved work has had its say. Resolves false if one of them stays. */
export async function restartSafely(): Promise<boolean> {
  for (const id of useWm.getState().order) if (wmActions.isGuarded(id) && !(await wmActions.close(id))) return false;
  location.reload();
  return true;
}
