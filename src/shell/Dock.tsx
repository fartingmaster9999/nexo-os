import { LayoutGrid, Pin, PinOff, Plus, X } from 'lucide-react';
import { useEffect, useState, type DragEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { getApp } from '@/apps/registry';
import type { AppManifest } from '@/apps/types';
import { TRASH } from '@/fs/path';
import { vfs, useDirectory } from '@/system/filesystem';
import { launch } from '@/system/launch';
import { moveToTrash } from '@/system/file-actions';
import { updateSettings, useSettings } from '@/system/settings';
import { readDraggedPaths, hasDraggedPaths } from '@/system/drag';
import { TrashIcon } from '@/ui/app-icons';
import { cx } from '@/ui/cx';
import { ask, SHELL_SCOPE } from '@/ui/dialog';
import { openMenu } from '@/ui/menu';
import { useWm, wmActions } from '@/wm/store';
import { shell, useShell } from './state';

const DOCK_TYPE = 'application/x-nexo-dock';

export async function confirmEmptyTrash(scope = SHELL_SCOPE): Promise<void> {
  await ask(scope, {
    title: 'Empty the trash?', body: 'Everything in it will be permanently deleted. This cannot be undone.', confirm: 'Empty trash', tone: 'danger',
    submit: () => vfs().emptyTrash(),
  });
}

export function setPinned(id: string, pinned: boolean): void {
  const list = useSettings.getState().pinned.filter((x) => x !== id);
  updateSettings({ pinned: pinned ? [...list, id] : list });
}

/** Click behavior users know from Ubuntu: launch, focus, minimize, or step through several windows. */
function activate(app: AppManifest): void {
  const s = useWm.getState();
  const mine = s.order.map((id) => s.windows[id]!).filter((w) => w.appId === app.id && !w.closing);
  if (!mine.length) launch(app.id);
  else if (mine.some((w) => w.id === s.focusedId) && useShell.getState().overview === 'closed') {
    if (mine.length === 1) wmActions.minimize(mine[0]!.id);
    else wmActions.focus(mine[0]!.id);
  } else {
    shell.closeOverview();
    wmActions.focus((mine.findLast((w) => w.workspace === s.workspace) ?? mine.at(-1)!).id);
  }
}

export function Dock() {
  const settings = useSettings();
  const compact = useWm((s) => s.compact);
  // Only which windows exist, so that moving one does not draw the dock again.
  const open = useWm(useShallow((s) => Object.values(s.windows).filter((w) => !w.closing).sort((a, b) => a.openedAt - b.openedAt).map((w) => w.id)));
  const windows = open.map((id) => useWm.getState().windows[id]!).filter(Boolean);
  const focusedId = useWm((s) => s.focusedId);
  const appsOpen = useShell((s) => s.overview === 'apps');
  const overview = useShell((s) => s.overview !== 'closed');
  const trash = useDirectory(TRASH);
  const [revealed, setRevealed] = useState(false);
  const [overTrash, setOverTrash] = useState(false);

  const bottom = compact || settings.dockPosition === 'bottom';
  const autohide = settings.dockAutohide && !compact;
  const shown = !autohide || revealed || overview;
  const size = compact ? 38 : settings.dockIconSize;

  const running = [...new Set(windows.map((w) => w.appId))];
  const pinned = settings.pinned.filter(getApp);
  const extra = running.filter((id) => !pinned.includes(id));

  const drop = (e: DragEvent, before: string) => {
    const id = e.dataTransfer.getData(DOCK_TYPE);
    if (!pinned.includes(id) || id === before) return; // drag data can come from any page
    e.preventDefault();
    const list = pinned.filter((x) => x !== id);
    list.splice(list.indexOf(before), 0, id);
    updateSettings({ pinned: list });
  };

  const item = (id: string, isPinned: boolean) => {
    const app = getApp(id)!;
    const mine = windows.filter((w) => w.appId === id);
    const active = mine.some((w) => w.id === focusedId);
    return (
      <DockButton key={id} label={app.name} bottom={bottom} active={active} windows={mine.length} dockApp={id}
        draggable={isPinned && !compact}
        onDragStart={(e) => { e.dataTransfer.setData(DOCK_TYPE, id); e.dataTransfer.effectAllowed = 'move'; }}
        onDragOver={(e) => { if (isPinned && e.dataTransfer.types.includes(DOCK_TYPE)) e.preventDefault(); }}
        onDrop={(e) => { if (isPinned) drop(e, id); }}
        onClick={() => activate(app)}
        onAuxClick={(e) => { if (e.button === 1) launch(id); }}
        onContextMenu={(e) => openMenu(e, [
          ...mine.map((w) => ({ label: useWm.getState().windows[w.id]?.title ?? app.name, checked: w.id === focusedId, run: () => { shell.closeOverview(); wmActions.focus(w.id); } })),
          'separator',
          !(app.singleton && mine.length) && { label: 'New window', icon: Plus, run: () => launch(id) },
          isPinned ? { label: 'Unpin from dock', icon: PinOff, run: () => setPinned(id, false) } : { label: 'Pin to dock', icon: Pin, run: () => setPinned(id, true) },
          'separator',
          mine.length > 0 && { label: mine.length > 1 ? `Close all ${mine.length} windows` : 'Close', icon: X, run: async () => { for (const w of mine) await wmActions.close(w.id); } },
        ], app.name)}>
        <app.icon size={size} />
      </DockButton>
    );
  };

  const full = trash.entries.length > 0;
  return (
    <>
      {autohide && <div className={cx('fixed z-40', bottom ? 'inset-x-0 bottom-0 h-1.5' : 'inset-y-0 left-0 w-1.5')} onPointerEnter={() => setRevealed(true)} />}
      <nav aria-label="Dock" data-shown={shown} onPointerLeave={() => setRevealed(false)} onFocus={() => setRevealed(true)} onBlur={() => setRevealed(false)}
        onContextMenu={(e) => openMenu(e, [{ label: 'Dock settings', run: () => launch('settings', { pane: 'dock' }) }])}
        className={cx('chrome fixed z-40 flex transition-transform duration-250 ease-shell',
          compact ? 'inset-x-0 bottom-0 h-[60px] items-center border-t border-line px-1.5'
            : bottom ? 'bottom-2 left-1/2 max-w-[calc(100vw-16px)] items-center rounded-2xl border border-line px-1.5'
              : 'top-[var(--panel-h)] bottom-0 left-0 flex-col items-center py-1.5',
          !compact && bottom && (shown ? '-translate-x-1/2' : '-translate-x-1/2 translate-y-[calc(100%+12px)]'),
          !compact && !bottom && !shown && '-translate-x-full')}>
        <div className={cx('flex min-h-0 min-w-0 [scrollbar-width:none]', bottom ? 'items-center overflow-x-auto' : 'flex-1 flex-col items-center overflow-y-auto', compact && 'flex-1')}>
          {pinned.map((id) => item(id, true))}
          {extra.length > 0 && pinned.length > 0 && <Divider bottom={bottom} />}
          {extra.map((id) => item(id, false))}
        </div>
        <Divider bottom={bottom} />
        {!compact && (
          <DockButton label={full ? `Trash, ${trash.entries.length} items` : 'Trash, empty'} bottom={bottom} highlight={overTrash}
            onClick={() => launch('files', { path: TRASH })}
            onDragOver={(e) => { if (hasDraggedPaths(e)) { e.preventDefault(); setOverTrash(true); } }}
            onDragLeave={() => setOverTrash(false)}
            onDrop={(e) => {
              setOverTrash(false);
              void moveToTrash(readDraggedPaths(e));
            }}
            onContextMenu={(e) => openMenu(e, [
              { label: 'Open', run: () => launch('files', { path: TRASH }) },
              { label: 'Empty trash…', danger: true, disabled: !full, run: () => void confirmEmptyTrash() },
            ])}>
            <TrashIcon size={size} className={full ? '' : 'opacity-70'} />
          </DockButton>
        )}
        <DockButton label="Show apps" bottom={bottom} active={appsOpen} onClick={() => shell.toggleOverview('apps')}>
          <span className="grid place-items-center text-ink" style={{ width: size, height: size }}><LayoutGrid size={size * 0.56} strokeWidth={1.7} /></span>
        </DockButton>
      </nav>
    </>
  );
}

const Divider = ({ bottom }: { bottom: boolean }) => <span className={cx('shrink-0 bg-line-strong', bottom ? 'mx-1.5 h-7 w-px' : 'my-1.5 h-px w-7')} />;

interface DockButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string; bottom: boolean; active?: boolean; highlight?: boolean; windows?: number; dockApp?: string;
}

function DockButton({ label, bottom, active, highlight, windows = 0, dockApp, children, ...rest }: DockButtonProps) {
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const [launching, setLaunching] = useState(false);
  useEffect(() => {
    if (!windows) return;
    setLaunching(true);
    const timer = setTimeout(() => setLaunching(false), 350);
    return () => clearTimeout(timer);
  }, [windows]);
  return (
    <button type="button" aria-label={windows ? `${label}, ${windows} open` : label} data-dock-app={dockApp} {...rest}
      onPointerEnter={(e) => {
        if (e.pointerType !== 'mouse') return;
        const box = e.currentTarget.getBoundingClientRect();
        setTip(bottom ? { x: box.x + box.width / 2, y: box.y - 10 } : { x: box.right + 10, y: box.y + box.height / 2 });
      }}
      onPointerLeave={() => setTip(null)} onPointerDown={() => setTip(null)}
      className="group relative grid shrink-0 place-items-center p-1 outline-offset-[-3px]">
      <span className={cx('grid place-items-center rounded-[10px] p-1 transition-[background,transform] duration-150 group-hover:bg-white/10 group-active:scale-92',
        (active || highlight) && 'bg-white/13', highlight && 'ring-2 ring-accent', launching && 'animate-launch')}>
        {children}
      </span>
      {windows > 0 && (
        <span aria-hidden className={cx('absolute flex gap-[3px]', bottom ? 'bottom-px left-1/2 -translate-x-1/2' : 'top-1/2 left-px -translate-y-1/2 flex-col')}>
          {Array.from({ length: Math.min(windows, 4) }, (_, i) => (
            <i key={i} className={cx('rounded-full transition-all', active ? 'bg-accent' : 'bg-white/60',
              active && windows === 1 ? (bottom ? 'h-[3px] w-4' : 'h-4 w-[3px]') : 'size-1')} />
          ))}
        </span>
      )}
      {tip && <span className={cx('popover pointer-events-none fixed z-[70] px-2.5 py-1 font-medium whitespace-nowrap', bottom ? '-translate-x-1/2 -translate-y-full' : '-translate-y-1/2')} style={{ left: tip.x, top: tip.y, animation: 'fade .12s' }}>{label.split(',')[0]}</span>}
    </button>
  );
}
