import { useMemo } from 'react';
import { effectiveRect, windowsOn } from '@/wm/core';
import { overviewLayout, type Rect } from '@/wm/geometry';
import { useWm } from '@/wm/store';
import { useShell } from './state';
import { WindowFrame } from './WindowFrame';

/** Space the overview leaves for its search field and workspace strip. */
const OVERVIEW_TOP = 208;
const OVERVIEW_TOP_COMPACT = 178;

/** Where each window sits in the overview. Shared with the overview's own hit targets. */
export function useOverviewSlots(): Record<string, Rect> {
  const mode = useShell((s) => s.overview);
  const query = useShell((s) => s.query);
  const { windows, order, workspace, area, compact } = useWm();
  return useMemo(() => {
    if (mode !== 'windows' || query) return {};
    // Opening order, not focus order, so slots do not shuffle between visits.
    const list = windowsOn({ windows, order }, workspace).filter((w) => !w.minimized)
      .sort((a, b) => a.openedAt - b.openedAt || a.id.localeCompare(b.id));
    const top = compact ? OVERVIEW_TOP_COMPACT : OVERVIEW_TOP;
    const room = { x: area.x + 36, y: area.y + top - 32, width: area.width - 72, height: area.height - top - 24 };
    const slots = overviewLayout(list.map((w) => effectiveRect({ area, compact }, w)), room);
    return Object.fromEntries(list.map((w, i) => [w.id, slots[i]!]));
  }, [mode, query, windows, order, workspace, area, compact]);
}

export function WindowLayer() {
  const ids = useWm((s) => s.order);
  const windows = useWm((s) => s.windows);
  const slots = useOverviewSlots();
  const overview = useShell((s) => s.overview !== 'closed');
  // Render in a stable order and stack with z-index: reordering DOM nodes would reload iframes.
  const stable = useMemo(() => [...ids].sort(), [ids]);
  return (
    <main aria-label="Windows" className={overview ? 'pointer-events-none fixed inset-0 z-[21]' : 'pointer-events-none fixed inset-0 z-10 [&>*]:pointer-events-auto'}>
      {stable.map((id) => <WindowFrame key={id} id={id} slot={slots[id] ?? null} z={ids.indexOf(id) + 1 + (windows[id]?.onTop ? 500 : 0)} />)}
    </main>
  );
}
