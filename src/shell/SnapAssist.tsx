import { useEffect } from 'react';
import { getApp } from '@/apps/registry';
import { windowsOn } from '@/wm/core';
import { oppositeHalf, snapRect, type SnapZone } from '@/wm/geometry';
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
  return assist && <Offer {...assist} />;
}

function Offer({ zone, ids }: { zone: 'left' | 'right'; ids: string[] }) {
  const area = useWm((s) => s.area);
  const split = useWm((s) => s.splits[s.workspace]);
  const windows = useWm((s) => s.windows);
  useEffect(() => {
    const close = () => shell.set({ assist: null });
    const away = (e: PointerEvent) => { if (!(e.target as Element).closest('[data-snap-assist] button')) close(); };
    const key = (e: KeyboardEvent) => { if (e.key !== 'Tab' && e.key !== 'Enter' && e.key !== ' ') close(); };
    // Anything that moves on from here ends the offer: another window, workspace or size.
    const unsubscribe = useWm.subscribe((now, before) => { if (now.focusedId !== before.focusedId || now.workspace !== before.workspace || now.area !== before.area) close(); });
    addEventListener('pointerdown', away, true);
    addEventListener('keydown', key, true);
    return () => {
      unsubscribe();
      removeEventListener('pointerdown', away, true);
      removeEventListener('keydown', key, true);
    };
  }, []);
  const r = snapRect(zone, area, split);
  const shown = ids.map((id) => windows[id]).filter((w) => w && !w.closing);
  if (!shown.length) return null;
  return (
    <div data-snap-assist role="group" aria-label="Choose a window for the other half" className="fixed z-[12] grid animate-fade place-content-center justify-items-center gap-4 bg-void/60 p-8 backdrop-blur-xl" style={{ left: r.x, top: r.y, width: r.width, height: r.height }}>
      <p className="text-base text-dim">Put another window here</p>
      <div className="flex max-w-[34rem] flex-wrap justify-center gap-2.5">
        {shown.map((w) => {
          const app = getApp(w!.appId)!;
          return (
            <button key={w!.id} type="button" onClick={() => { shell.set({ assist: null }); wmActions.snap(w!.id, zone); wmActions.focus(w!.id); }}
              className="popover grid w-36 justify-items-center gap-2 px-3 py-4 transition-colors hover:!bg-hover">
              <app.icon size={44} /><span className="max-w-full truncate font-medium">{w!.title}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
