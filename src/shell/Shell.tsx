import { useEffect, useLayoutEffect } from 'react';
import { startSettings, useSettings } from '@/system/settings';
import { isRestarting } from '@/system/erase';
import { startSessionSaver } from '@/system/session';
import { startTimers } from '@/system/timers';
import { IconDefs } from '@/ui/app-icons';
import { DialogLayer, SHELL_SCOPE } from '@/ui/dialog';
import { MenuLayer, startTouchMenus } from '@/ui/menu';
import { wmActions } from '@/wm/store';
import { DesktopSurface, Wallpaper } from './Desktop';
import { Dock } from './Dock';
import { Overview } from './Overview';
import { SnapPreview, Snackbar, SuspendScreen, Switcher, Toasts } from './Overlays';
import { QuickLookLayer } from './QuickLookLayer';
import { SnapAssist } from './SnapAssist';
import { startShortcuts } from './shortcuts';
import { TopPanel } from './TopPanel';
import { WindowLayer } from './WindowLayer';

const PANEL = 32;
const COMPACT_DOCK = 60;
export const COMPACT_WIDTH = 720;

/** Work area: what is left of the viewport once the panel and dock have taken their share. */
export function workArea(width: number, height: number, dock: { position: 'left' | 'bottom'; icon: number; autohide: boolean }) {
  const compact = width < COMPACT_WIDTH;
  if (compact) return { compact, area: { x: 0, y: PANEL, width, height: height - PANEL - COMPACT_DOCK } };
  const thickness = dock.icon + 16;
  const left = dock.position === 'left' && !dock.autohide ? thickness : 0;
  const bottom = dock.position === 'bottom' && !dock.autohide ? thickness + 16 : 0;
  return { compact, area: { x: left, y: PANEL, width: width - left, height: height - PANEL - bottom } };
}

/**
 * The height there is to use. An iPhone or iPad lays its keyboard over the page without a word to
 * it, except here. Zooming in makes the same number smaller, and is not a keyboard.
 */
export function usableHeight(whole = innerHeight, seen = globalThis.visualViewport): number {
  return seen && Math.abs(seen.scale - 1) < 0.01 && seen.height < whole - 120 ? Math.round(seen.height) : whole;
}

export function syncArea(): void {
  const s = useSettings.getState();
  const height = usableHeight();
  if (height < innerHeight) scrollTo(0, 0); // the page was pushed up to show the field, which now has room
  const { area, compact } = workArea(innerWidth, height, { position: s.dockPosition, icon: s.dockIconSize, autohide: s.dockAutohide });
  wmActions.setArea(area, compact);
  document.documentElement.style.setProperty('--dock-b', `${Math.max(0, innerHeight - area.y - area.height)}px`);
}

export function Shell() {
  const nightLight = useSettings((s) => s.nightLight);
  // Before the desktop is drawn, so the first key press already counts.
  useLayoutEffect(startShortcuts, []);
  useEffect(() => {
    const stops = [startSettings(), startSessionSaver(), startTimers(), startTouchMenus(), useSettings.subscribe(syncArea)];
    addEventListener('resize', syncArea);
    visualViewport?.addEventListener('resize', syncArea);
    const warn = (e: BeforeUnloadEvent) => { if (wmActions.hasGuards() && !isRestarting()) e.preventDefault(); };
    addEventListener('beforeunload', warn);
    // Files dropped anywhere unexpected would otherwise navigate the whole page away.
    const swallow = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    addEventListener('dragover', swallow);
    addEventListener('drop', swallow);
    return () => {
      stops.forEach((stop) => stop());
      removeEventListener('resize', syncArea);
      visualViewport?.removeEventListener('resize', syncArea);
      removeEventListener('beforeunload', warn);
      removeEventListener('dragover', swallow);
      removeEventListener('drop', swallow);
    };
  }, []);

  return (
    // The browser's own menu breaks the illusion everywhere except text fields, where it is useful.
    <div className="contents" onContextMenu={(e) => { if (!(e.target as Element).closest('input,textarea,.selectable')) e.preventDefault(); }}>
      <IconDefs />
      <Wallpaper />
      <DesktopSurface />
      <SnapPreview />
      <Overview />
      <WindowLayer />
      <SnapAssist />
      <Dock />
      <TopPanel />
      <Toasts />
      <Snackbar />
      <Switcher />
      <QuickLookLayer />
      <DialogLayer scope={SHELL_SCOPE} />
      <MenuLayer />
      {nightLight && <div aria-hidden className="pointer-events-none fixed inset-0 z-[120] bg-[#ff8a1f] opacity-24 mix-blend-multiply" />}
      <SuspendScreen />
    </div>
  );
}
