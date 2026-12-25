import { Copy, Minus, Square, X } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { getApp } from '@/apps/registry';
import { WindowContext } from '@/system/window-api';
import { cx } from '@/ui/cx';
import { DialogLayer } from '@/ui/dialog';
import { openMenu } from '@/ui/menu';
import { MAX_WORKSPACES, effectiveRect } from '@/wm/core';
import { resizeRect, snapRect, snapZoneAt, type Rect, type ResizeEdge } from '@/wm/geometry';
import { useWm, wmActions } from '@/wm/store';
import { AppHost } from './AppHost';
import { shell, useShell } from './state';

const EDGES: Record<ResizeEdge, string> = {
  n: '-top-1 inset-x-3 h-2 cursor-ns-resize', s: '-bottom-1 inset-x-3 h-2 cursor-ns-resize',
  w: '-left-1 inset-y-3 w-2 cursor-ew-resize', e: '-right-1 inset-y-3 w-2 cursor-ew-resize',
  nw: '-top-1 -left-1 size-4 cursor-nwse-resize', se: '-bottom-1 -right-1 size-4 cursor-nwse-resize',
  ne: '-top-1 -right-1 size-4 cursor-nesw-resize', sw: '-bottom-1 -left-1 size-4 cursor-nesw-resize',
};

export function windowMenu(id: string) {
  const s = useWm.getState();
  const w = s.windows[id];
  if (!w) return [];
  return [
    { label: 'Minimize', icon: Minus, run: () => wmActions.minimize(id) },
    !s.compact && { label: w.snap === 'maximized' ? 'Restore' : 'Maximize', icon: Square, run: () => wmActions.toggleMaximize(id) },
    !s.compact && { label: 'Tile left', run: () => wmActions.snap(id, 'left') },
    !s.compact && { label: 'Tile right', run: () => wmActions.snap(id, 'right') },
    'separator' as const,
    !s.compact && { label: 'Always on top', checked: w.onTop, run: () => wmActions.toggleOnTop(id) },
    { label: 'Move to previous workspace', disabled: w.workspace === 0, run: () => wmActions.sendToWorkspace(id, w.workspace - 1, true) },
    { label: 'Move to next workspace', disabled: w.workspace >= MAX_WORKSPACES - 1, run: () => wmActions.sendToWorkspace(id, w.workspace + 1, true) },
    'separator' as const,
    { label: 'Close', icon: X, hint: 'Alt+Q', run: () => void wmActions.close(id) },
  ];
}

interface FrameProps { id: string; z: number; slot: Rect | null }

export const WindowFrame = memo(function WindowFrame({ id, z, slot }: FrameProps) {
  const w = useWm((s) => s.windows[id]);
  const area = useWm((s) => s.area);
  const compact = useWm((s) => s.compact);
  const workspace = useWm((s) => s.workspace);
  const focused = useWm((s) => s.focusedId === id);
  const overview = useShell((s) => s.overview);
  const lift = useShell((s) => (s.overviewDrag?.id === id ? s.overviewDrag : null));
  const [live, setLive] = useState(false);
  const [header, setHeader] = useState<HTMLElement | null>(null);
  const [headerClaimed, claimHeader] = useState(false);
  const frame = useRef<HTMLElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  const slots = useMemo(() => ({ id, header, claimHeader }), [id, header]);

  /** Put keyboard focus back wherever it last was in this window, or in its text if it has not been there yet. */
  const takeFocus = useCallback(() => {
    const root = frame.current;
    const active = document.activeElement;
    if (!root || (root !== active && root.contains(active))) return;
    const target = lastFocus.current?.isConnected ? lastFocus.current : root.querySelector('textarea') ?? root;
    target.focus({ preventScroll: true });
  }, []);
  // Keyboard focus follows window focus.
  useEffect(() => {
    if (focused && overview === 'closed') takeFocus();
  }, [focused, overview, takeFocus]);

  const startDrag = useCallback((e: PointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest('button,input,a,select,[data-no-drag]')) return;
    const start = useWm.getState();
    const win = start.windows[id]!;
    if (start.compact) return;
    const from = effectiveRect(start, win);
    // Tearing a snapped window off keeps the pointer at the same fraction of its title bar.
    const ratio = (e.clientX - from.x) / from.width;
    const origin = win.snap ? { ...win.rect, x: e.clientX - win.rect.width * ratio, y: from.y } : win.rect;
    const bar = e.currentTarget as HTMLElement;
    const { clientX, clientY, pointerId } = e;
    let moving = false;
    let zone: ReturnType<typeof snapZoneAt> = null;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - clientX, dy = ev.clientY - clientY;
      if (!moving) {
        if (Math.hypot(dx, dy) < 5) return;
        moving = true;
        bar.setPointerCapture(pointerId);
        setLive(true);
      }
      wmActions.move(id, { ...origin, x: origin.x + dx, y: origin.y + dy });
      const next = snapZoneAt({ x: ev.clientX, y: ev.clientY }, start.area);
      if (next !== zone) {
        zone = next;
        shell.set({ snapPreview: zone && snapRect(zone, start.area) });
      }
    };
    const end = (ev: PointerEvent) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      setLive(false);
      shell.set({ snapPreview: null });
      if (zone && ev.type === 'pointerup') {
        // Restoring later should return to where the drag began, not to the screen edge.
        wmActions.move(id, win.rect);
        wmActions.snap(id, zone);
      }
    };
    // On the window: a quick flick leaves the title bar before the drag threshold is reached.
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  }, [id]);

  // Native listeners, because apps render into the title bar through a portal: React would send
  // those events up through the app instead of through this header.
  const titlebar = useRef<HTMLElement>(null);
  const exists = Boolean(w);
  useEffect(() => {
    const bar = titlebar.current;
    if (!bar) return;
    const onDoubleClick = (e: MouseEvent) => {
      if (useWm.getState().compact || (e.target as Element).closest('button,input,[data-no-drag]')) return;
      wmActions.toggleMaximize(id);
    };
    const onContextMenu = (e: MouseEvent) => {
      if ((e.target as Element).closest('input')) return;
      openMenu(e, windowMenu(id), 'Window menu');
    };
    // Moving or maximizing a window must not take the keyboard away from what is inside it.
    const keepFocus = (e: MouseEvent) => {
      const target = e.target as Element;
      if (target.closest('button,input,a,select,[data-no-drag]') && !target.closest('[data-window-controls]')) return;
      e.preventDefault();
      takeFocus();
    };
    bar.addEventListener('mousedown', keepFocus);
    bar.addEventListener('pointerdown', startDrag);
    bar.addEventListener('dblclick', onDoubleClick);
    bar.addEventListener('contextmenu', onContextMenu);
    return () => {
      bar.removeEventListener('mousedown', keepFocus);
      bar.removeEventListener('pointerdown', startDrag);
      bar.removeEventListener('dblclick', onDoubleClick);
      bar.removeEventListener('contextmenu', onContextMenu);
    };
  }, [id, startDrag, takeFocus, exists]);

  const startResize = (edge: ResizeEdge) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const s = useWm.getState();
    const from = effectiveRect(s, s.windows[id]!);
    const move = (ev: PointerEvent) => {
      setLive(true);
      wmActions.resize(id, resizeRect(from, edge, { x: ev.clientX - e.clientX, y: ev.clientY - e.clientY }, w!.minSize, s.area));
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      setLive(false);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  if (!w) return null;
  const app = getApp(w.appId);
  if (!app) return null;

  const rect = effectiveRect({ area, compact }, w);
  const away = w.workspace !== workspace;
  const inOverview = overview !== 'closed';
  const hidden = w.minimized || away || (inOverview && !slot);
  let transform = `translate3d(${rect.x + (w.workspace - workspace) * (innerWidth + 60)}px, ${rect.y}px, 0)`;
  if (slot) {
    transform = `translate3d(${slot.x + (lift?.dx ?? 0)}px, ${slot.y + (lift?.dy ?? 0)}px, 0) scale(${slot.width / rect.width})`;
  } else if (w.minimized) {
    const dock = document.querySelector(`[data-dock-app="${w.appId}"]`)?.getBoundingClientRect();
    if (dock) transform = `translate3d(${dock.x}px, ${dock.y}px, 0) scale(${dock.width / rect.width})`;
  }
  const square = !slot && (compact || w.snap !== null);

  return (
    <section ref={frame} className="window outline-none" role="region" aria-label={w.title} tabIndex={-1} data-quiet-focus
      data-window={id} data-app={w.appId} data-focused={focused || inOverview} data-live={live || Boolean(lift)} data-hidden={hidden} data-closing={w.closing} data-square={square}
      inert={hidden || inOverview || w.closing}
      style={{ width: rect.width, height: rect.height, transform, opacity: hidden && !away ? 0 : 1, zIndex: lift ? 999 : z }}
      onPointerDownCapture={() => wmActions.focus(id)}
      onFocusCapture={(e) => { if (e.target !== frame.current) lastFocus.current = e.target as HTMLElement; }}>
      <div className="window-inner flex min-h-0 flex-1 flex-col overflow-hidden">
        <header ref={titlebar} className="titlebar relative flex h-[42px] shrink-0 touch-none items-center gap-2 pr-2 pl-3">
          <div ref={setHeader} className="flex h-full min-w-0 flex-1 items-center gap-2">
            {!headerClaimed && <><app.icon size={18} /><h1 className="truncate font-medium">{w.title}</h1></>}
          </div>
          <div className="flex shrink-0 items-center gap-1" role="group" aria-label="Window controls" data-window-controls>
            <Control label="Minimize" onClick={() => wmActions.minimize(id)}><Minus size={14} strokeWidth={2.2} /></Control>
            {!compact && (
              <Control label={w.snap === 'maximized' ? 'Restore' : 'Maximize'} onClick={() => wmActions.toggleMaximize(id)}>
                {w.snap === 'maximized' ? <Copy size={12} strokeWidth={2.2} className="-scale-x-100" /> : <Square size={11} strokeWidth={2.4} />}
              </Control>
            )}
            <Control label="Close" danger onClick={() => void wmActions.close(id)}><X size={14} strokeWidth={2.2} /></Control>
          </div>
        </header>
        <div className="relative min-h-0 flex-1">
          <WindowContext value={slots}><AppHost app={app} args={w.args} /></WindowContext>
        </div>
      </div>
      <DialogLayer scope={id} />
      {!compact && w.snap !== 'maximized' && !inOverview && (Object.keys(EDGES) as ResizeEdge[]).map((edge) => (
        <div key={edge} data-resize={edge} className={cx('absolute touch-none', EDGES[edge])} onPointerDown={startResize(edge)} onMouseDown={(e) => e.preventDefault()} />
      ))}
    </section>
  );
});

function Control({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={cx('grid size-[26px] place-items-center rounded-full bg-white/7 text-dim transition-colors hover:text-white', danger ? 'hover:bg-danger-fill' : 'hover:bg-white/16')}>
      {children}
    </button>
  );
}
