import { FilePlus, FolderPlus, Image as ImageIcon, LayoutGrid, Settings, SquareTerminal } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { isTap } from '@/lib/pointer';
import { DESKTOP, HOME } from '@/fs/path';
import type { FsEntry } from '@/fs/types';
import { hasDraggedPaths, hasHostFiles, readDraggedPaths, startPathDrag } from '@/system/drag';
import { createEntry, importFiles, moveToTrash, paste, renameEntry, reverseFiles, transfer, useClipboard } from '@/system/file-actions';
import { fileMenu } from '@/system/file-menu';
import { useDirectory, vfs } from '@/system/filesystem';
import { launch, openPath } from '@/system/launch';
import { showQuickLook } from '@/system/quick-look';
import { useUndo } from '@/system/undo';
import { storage, updateSettings, useSettings } from '@/system/settings';
import { ACCENTS } from '@/theme/accents';
import { isWallpaperId, paintWallpaper } from '@/theme/wallpapers';
import { FileIcon } from '@/ui/FileIcon';
import { cx } from '@/ui/cx';
import { SHELL_SCOPE } from '@/ui/dialog';
import { openMenu } from '@/ui/menu';
import { useWm, wmActions } from '@/wm/store';

export function Wallpaper() {
  const wallpaper = useSettings((s) => s.wallpaper);
  const accent = useSettings((s) => ACCENTS[s.accent].base);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<string | null>(null);
  const file = wallpaper.startsWith('file:') ? wallpaper.slice(5) : null;

  useEffect(() => {
    if (!file) { setImage(null); return; }
    let url = '';
    let stale = false;
    Promise.all([vfs().readBytes(file), vfs().stat(file)]).then(([bytes, { mime }]) => {
      if (stale) return;
      url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
      setImage(url);
    }, () => updateSettings({ wallpaper: 'obsidian' })); // the picture was deleted
    return () => { stale = true; URL.revokeObjectURL(url); };
  }, [file]);

  useLayoutEffect(() => {
    if (file) return;
    const paint = () => {
      const el = canvas.current;
      if (!el) return;
      const ratio = Math.min(devicePixelRatio || 1, 2);
      el.width = Math.round(innerWidth * ratio);
      el.height = Math.round(innerHeight * ratio);
      paintWallpaper(el, isWallpaperId(wallpaper) ? wallpaper : 'obsidian', accent);
    };
    paint();
    let timer: ReturnType<typeof setTimeout>;
    const onResize = () => { clearTimeout(timer); timer = setTimeout(paint, 120); };
    addEventListener('resize', onResize);
    return () => { clearTimeout(timer); removeEventListener('resize', onResize); };
  }, [wallpaper, accent, file]);

  return (
    <div aria-hidden className="fixed inset-0 bg-void">
      {image ? <img src={image} alt="" className="size-full object-cover" draggable={false} /> : <canvas ref={canvas} className="size-full" />}
    </div>
  );
}

// ── Icons ────────────────────────────────────────────────────────────────────

const CELL = { width: 98, height: 104 };
const LAYOUT_KEY = 'nexo.desktop-icons';
type Cell = { col: number; row: number };
type Layout = Record<string, Cell>;

function readLayout(): Layout {
  try {
    const value = JSON.parse(storage.get(LAYOUT_KEY) ?? '{}') as Layout;
    return Object.fromEntries(Object.entries(value).filter(([, c]) => Number.isInteger(c?.col) && Number.isInteger(c?.row)));
  } catch {
    return {};
  }
}

/** Honour saved cells where they fit, then flow everything else down the columns from the left. */
export function arrange(ids: string[], saved: Layout, cols: number, rows: number): Layout {
  const taken = new Set<string>();
  const out: Layout = {};
  const key = (c: Cell) => `${c.col},${c.row}`;
  for (const id of ids) {
    const cell = saved[id];
    if (cell && cell.col < cols && cell.row < rows && !taken.has(key(cell))) {
      out[id] = cell;
      taken.add(key(cell));
    }
  }
  let n = 0;
  for (const id of ids) {
    if (out[id]) continue;
    let cell: Cell;
    do cell = { col: Math.floor(n / rows), row: n % rows }; while (n++ < cols * rows && taken.has(key(cell)));
    out[id] = cell;
    taken.add(key(cell));
  }
  return out;
}

const HOME_ENTRY = { id: 'home', name: 'Home', path: HOME, kind: 'directory', mime: '' } as FsEntry;

export function DesktopSurface() {
  const { entries } = useDirectory(DESKTOP);
  const showIcons = useSettings((s) => s.desktopIcons);
  const area = useWm((s) => s.area);
  const [saved, setSaved] = useState(readLayout);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const dragOffset = useRef({ x: 0, y: 0 });

  const icons = showIcons ? [HOME_ENTRY, ...entries.filter((e) => !e.name.startsWith('.'))] : [];
  const cols = Math.max(1, Math.floor((area.width - 16) / CELL.width));
  const rows = Math.max(1, Math.floor((area.height - 16) / CELL.height));
  const layout = arrange(icons.map((e) => e.id), saved, cols, rows);
  const chosen = icons.filter((e) => selected.has(e.id));
  const paths = chosen.filter((e) => e !== HOME_ENTRY).map((e) => e.path);

  const place = (next: Layout) => {
    setSaved(next);
    storage.set(LAYOUT_KEY, JSON.stringify(next));
  };

  useEffect(() => {
    const tidy = () => setSaved({});
    addEventListener('nexo:tidy', tidy);
    return () => removeEventListener('nexo:tidy', tidy);
  }, []);

  const startMarquee = (e: ReactPointerEvent) => {
    if (e.target !== root.current) return;
    wmActions.blur();
    root.current.focus({ preventScroll: true });
    if (!e.ctrlKey && !e.shiftKey) setSelected(new Set());
    if (e.button !== 0 || e.pointerType !== 'mouse') return;
    const from = { x: e.clientX, y: e.clientY };
    const el = root.current;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const box = { x: Math.min(from.x, ev.clientX), y: Math.min(from.y, ev.clientY), w: Math.abs(ev.clientX - from.x), h: Math.abs(ev.clientY - from.y) };
      setMarquee(box);
      const hit = [...el.querySelectorAll<HTMLElement>('[data-icon]')].filter((node) => {
        const r = node.getBoundingClientRect();
        return r.left < box.x + box.w && r.right > box.x && r.top < box.y + box.h && r.bottom > box.y;
      });
      setSelected(new Set(hit.map((node) => node.dataset.icon!)));
    };
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      setMarquee(null);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };

  const onDrop = (e: DragEvent) => {
    if (hasHostFiles(e)) {
      e.preventDefault();
      void importFiles([...e.dataTransfer.files], DESKTOP);
      return;
    }
    if (!hasDraggedPaths(e)) return;
    e.preventDefault();
    const dragged = readDraggedPaths(e);
    const target = { x: e.clientX - dragOffset.current.x - area.x - 8 + CELL.width / 2, y: e.clientY - dragOffset.current.y - area.y - 8 + CELL.height / 2 };
    const cell = { col: Math.min(cols - 1, Math.max(0, Math.floor(target.x / CELL.width))), row: Math.min(rows - 1, Math.max(0, Math.floor(target.y / CELL.height))) };
    const lead = icons.find((i) => i.path === dragged[0]);
    const from = lead && layout[lead.id];
    if (from) {
      // Moving a group keeps its shape. Everyone else is pinned first, so nothing else reflows.
      const next = { ...layout };
      const group = icons.filter((i) => dragged.includes(i.path));
      for (const icon of group) delete next[icon.id];
      const moved: Layout = {};
      for (const icon of group) {
        const at = layout[icon.id]!;
        const to = { col: at.col + cell.col - from.col, row: at.row + cell.row - from.row };
        if (to.col < 0 || to.row < 0 || Object.values(next).some((c) => c.col === to.col && c.row === to.row)) return;
        moved[icon.id] = to;
      }
      place({ ...next, ...moved });
    }
    void transfer(dragged, DESKTOP, e.ctrlKey ? 'copy' : 'move');
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') chosen.forEach((i) => void openPath(i.path));
    else if (e.key === 'Delete' && paths.length) void moveToTrash(paths);
    else if (e.key === 'F2' && paths.length === 1) void renameEntry(SHELL_SCOPE, paths[0]!);
    else if (e.key === 'a' && e.ctrlKey) setSelected(new Set(icons.map((i) => i.id)));
    else if (e.key === 'c' && e.ctrlKey && paths.length) useClipboard.setState({ paths, mode: 'copy' });
    else if (e.key === 'x' && e.ctrlKey && paths.length) useClipboard.setState({ paths, mode: 'cut' });
    else if (e.key === 'v' && e.ctrlKey) void paste(DESKTOP);
    else if (e.key.toLowerCase() === 'z' && e.ctrlKey) void reverseFiles(e.shiftKey ? 'redo' : 'undo');
    else if (e.key === 'y' && e.ctrlKey) void reverseFiles('redo');
    else if (e.key === ' ' && !e.ctrlKey && chosen.length) showQuickLook(chosen, icons);
    else if (e.key.startsWith('Arrow') && icons.length) {
      const at = chosen[0] && layout[chosen[0].id];
      const dir = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key]!;
      const ranked = !at ? icons : icons.filter((i) => {
        const c = layout[i.id]!;
        return dir[0] ? (c.col - at.col) * dir[0]! > 0 : c.col === at.col && (c.row - at.row) * dir[1]! > 0;
      }).sort((a, b) => dist(layout[a.id]!, at) - dist(layout[b.id]!, at));
      if (ranked[0]) setSelected(new Set([ranked[0].id]));
    } else return;
    e.preventDefault();
  };

  return (
    <div ref={root} role="group" aria-label="Desktop" tabIndex={0} data-quiet-focus className="fixed inset-0 outline-none"
      onPointerDown={startMarquee} onKeyDown={onKeyDown}
      onDragOver={(e) => { if (hasDraggedPaths(e) || hasHostFiles(e)) e.preventDefault(); }} onDrop={onDrop}
      onContextMenu={(e) => { if (e.target === root.current || !chosen.length) openMenu(e, desktopMenu(), 'Desktop menu'); }}>
      {icons.map((entry) => (
        <DesktopIcon key={entry.id} entry={entry} cell={layout[entry.id]!} origin={area} selected={selected.has(entry.id)}
          onSelect={(add) => setSelected((s) => {
            if (!add) return s.has(entry.id) ? s : new Set([entry.id]);
            const next = new Set(s);
            if (!next.delete(entry.id)) next.add(entry.id);
            return next;
          })}
          onDragStart={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            dragOffset.current = { x: e.clientX - box.x, y: e.clientY - box.y };
            const others = paths.filter((p) => p !== entry.path);
            startPathDrag(e, selected.has(entry.id) ? [entry.path, ...others] : [entry.path]);
          }}
          onMenu={(e) => {
            const group = selected.has(entry.id) ? chosen : [entry];
            setSelected(new Set(group.map((i) => i.id)));
            openMenu(e, entry === HOME_ENTRY ? [{ label: 'Open', run: () => void openPath(HOME) }] : fileMenu(SHELL_SCOPE, group), entry.name);
          }} />
      ))}
      {marquee && <div className="pointer-events-none fixed rounded-[3px] border border-accent bg-accent-soft" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
    </div>
  );
}

const dist = (a: Cell, b: Cell) => Math.abs(a.col - b.col) * 10 + Math.abs(a.row - b.row);

function desktopMenu() {
  const last = useUndo.getState().past.findLast((e) => e.kind === 'file');
  const canPaste = useClipboard.getState().paths.length > 0;
  return [
    { label: 'New folder…', icon: FolderPlus, run: () => void createEntry(SHELL_SCOPE, DESKTOP, 'directory') },
    { label: 'New file…', icon: FilePlus, run: () => void createEntry(SHELL_SCOPE, DESKTOP, 'file') },
    { label: 'Paste', disabled: !canPaste, run: () => void paste(DESKTOP) },
    { label: last ? `Undo ${last.label[0]!.toLowerCase()}${last.label.slice(1)}` : 'Undo', hint: 'Ctrl+Z', disabled: !last, run: () => void reverseFiles('undo') },
    'separator' as const,
    { label: 'Show desktop in Files', run: () => void launch('files', { path: DESKTOP }) },
    { label: 'Open in Terminal', icon: SquareTerminal, run: () => void launch('terminal', { cwd: DESKTOP }) },
    { label: 'Tidy up icons', icon: LayoutGrid, run: () => { storage.set(LAYOUT_KEY, '{}'); dispatchEvent(new Event('nexo:tidy')); } },
    'separator' as const,
    { label: 'Change wallpaper…', icon: ImageIcon, run: () => void launch('settings', { pane: 'appearance' }) },
    { label: 'Settings', icon: Settings, run: () => void launch('settings') },
  ];
}

interface IconProps {
  entry: FsEntry; cell: Cell; origin: { x: number; y: number }; selected: boolean;
  onSelect: (add: boolean) => void; onDragStart: (e: DragEvent<HTMLElement>) => void; onMenu: (e: React.MouseEvent) => void;
}

function DesktopIcon({ entry, cell, origin, selected, onSelect, onDragStart, onMenu }: IconProps) {
  const [over, setOver] = useState(false);
  const cut = useClipboard((s) => s.mode === 'cut' && s.paths.includes(entry.path));
  const folder = entry.kind === 'directory';
  return (
    <div data-icon={entry.id} role="button" aria-pressed={selected} draggable={entry !== HOME_ENTRY}
      style={{ left: origin.x + 8 + cell.col * CELL.width, top: origin.y + 8 + cell.row * CELL.height, width: CELL.width - 8, height: CELL.height - 8 }}
      className="absolute flex flex-col items-center gap-1 pt-1.5 text-center"
      onPointerDown={(e) => {
        wmActions.blur();
        e.currentTarget.parentElement!.focus({ preventScroll: true });
        if (e.button === 0) onSelect(e.ctrlKey || e.shiftKey);
      }}
      onDoubleClick={() => void openPath(entry.path)}
      onClick={(e) => { if (isTap(e)) void openPath(entry.path); }}
      onContextMenu={onMenu} onDragStart={onDragStart}
      onDragOver={(e) => { if (folder && hasDraggedPaths(e)) { e.preventDefault(); e.stopPropagation(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        if (!folder || !hasDraggedPaths(e)) return;
        e.preventDefault();
        e.stopPropagation();
        void transfer(readDraggedPaths(e), entry.path, e.ctrlKey ? 'copy' : 'move');
      }}>
      <span className={cx('rounded-lg p-1 transition-colors', selected && 'bg-white/14', over && 'bg-accent-soft ring-2 ring-accent', cut && 'opacity-45')}><FileIcon entry={entry} size={48} /></span>
      <span className={cx('line-clamp-2 max-w-full rounded-[5px] px-1.5 py-px text-xs leading-snug font-medium break-words [text-shadow:0_1px_3px_#000]', selected && 'bg-accent-fill text-accent-on [text-shadow:none]')}>{entry.name}</span>
    </div>
  );
}
