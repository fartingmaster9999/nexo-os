import { useEffect } from 'react';
import { usePart } from '@/lib/parts';
import { windowsOn } from '@/wm/core';
import { oppositeHalf, type SnapZone } from '@/wm/geometry';
import { useWm, wmActions } from '@/wm/store';
import { shell, useShell } from './state';

/** Tile a window, then offer the others for the half beside it if that is still free. */
export function tile(id: string, zone: SnapZone): void {
  wmActions.snap(id, zone);
  const s = useWm.getState();
  const free = oppositeHalf(zone);
  if (!free || s.compact) return;
  const others = windowsOn(s, s.workspace).filter((w) => w.id !== id);
  // A window that is already tiled over there has made that choice.
  if (others.some((w) => !w.minimized && w.snap?.includes(free))) return;
  if (others.length) shell.set({ assist: { zone: free, ids: others.reverse().slice(0, 6).map((w) => w.id) } });
}

export function SnapAssist() {
  const assist = useShell((s) => s.assist);
  const { part, error } = usePart('popups', assist !== null);
  useEffect(() => { if (assist && error) shell.set({ assist: null }); }, [assist, error]); // only an offer
  return assist && part ? <part.SnapOffer {...assist} /> : null;
}
