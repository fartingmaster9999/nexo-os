import { ArrowLeft, ArrowRight, ArrowUp, Download, Eye, FileText, FolderOpen, FolderPlus, HardDrive, History, House, Image, Info, LayoutGrid, List, Menu, Monitor, NotebookPen, Search, SquareTerminal, Trash2, Undo2, Upload, X } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { isTap } from '@/lib/pointer';
import type { AppProps } from '@/apps/types';
import { describeType } from '@/fs/mime';
import { DESKTOP, HOME, TRASH, basename, dirname, isInside, segments } from '@/fs/path';
import type { FsEntry } from '@/fs/types';
import { formatBytes, formatModified, plural } from '@/lib/format';
import { hasDraggedPaths, hasHostFiles, readDraggedPaths, startPathDrag } from '@/system/drag';
import { createEntry, importFiles, moveToTrash, paste, renameEntry, restoreFromTrash, reverseFiles, transfer, useClipboard } from '@/system/file-actions';
import { fileMenu } from '@/system/file-menu';
import { useDirectory, vfs } from '@/system/filesystem';
import { launch, openPath } from '@/system/launch';
import { showHistory, showQuickLook } from '@/system/quick-look';
import { useSettings } from '@/system/settings';
import { useUndo } from '@/system/undo';
import { HeaderBar, useWindow } from '@/system/window-api';
import { Part } from '@/ui/Part';
import { FileIcon } from '@/ui/FileIcon';
import { Button, EmptyState, IconButton, Spinner } from '@/ui/controls';
import { cx } from '@/ui/cx';
import { openMenu, type MenuItem } from '@/ui/menu';

const PLACES = [
  { path: HOME, name: 'Home', icon: House },
  { path: DESKTOP, name: 'Desktop', icon: Monitor },
  { path: `${HOME}/Documents`, name: 'Documents', icon: FileText },
  { path: `${HOME}/Documents/Notes`, name: 'Notes', icon: NotebookPen },
  { path: `${HOME}/Downloads`, name: 'Downloads', icon: Download },
  { path: `${HOME}/Pictures`, name: 'Pictures', icon: Image },
  { path: TRASH, name: 'Trash', icon: Trash2 },
  { path: '/', name: 'Virtual disk', icon: HardDrive },
];
const placeName = (path: string) => PLACES.find((p) => p.path === path)?.name ?? basename(path);

type SortKey = 'name' | 'size' | 'modifiedAt';
interface ViewState { view: 'grid' | 'list'; hidden: boolean; details: boolean }

export default function FilesApp({ args }: AppProps) {
  const win = useWindow();
  const start = typeof args.path === 'string' ? args.path : HOME;
  const [trail, setTrail] = useState({ paths: [start], at: 0 });
  const path = trail.paths[trail.at]!;
  const [options, setOptions] = useState<ViewState>({ view: args.view === 'list' ? 'list' : 'grid', hidden: args.hidden === true, details: args.details === true });
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: 'name', down: false });
  const [query, setQuery] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [sidebar, setSidebar] = useState(false);
  const [dropping, setDropping] = useState(false);
  const anchor = useRef<string | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const directory = useDirectory(path);
  const inTrash = path === TRASH || isInside(path, TRASH);

  const go = (to: string) => {
    if (to !== path) setTrail((t) => ({ paths: [...t.paths.slice(0, t.at + 1), to], at: t.at + 1 }));
    setSidebar(false);
  };
  const step = (delta: number) => setTrail((t) => ({ ...t, at: Math.min(t.paths.length - 1, Math.max(0, t.at + delta)) }));

  useEffect(() => { if (start !== path) go(start); }, [start]); // oxlint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    win.setTitle(placeName(path));
    win.setArgs({ path, ...options });
    setSelected(new Set());
    setQuery(null);
  }, [path]); // oxlint-disable-line react-hooks/exhaustive-deps
  useEffect(() => win.setArgs({ path, ...options }), [options]); // oxlint-disable-line react-hooks/exhaustive-deps

  const { names: found, lines } = useSearchResults(query, path);
  const last = useUndo((s) => s.past.findLast((e) => e.kind === 'file')?.label);
  const entries = useMemo(() => {
    const base = (found ?? directory.entries).filter((e) => options.hidden || !e.name.startsWith('.'));
    if (sort.key === 'name') return sort.down ? [...base].reverse() : base;
    const key = sort.key;
    return [...base].sort((a, b) => (a[key] - b[key]) * (sort.down ? -1 : 1));
  }, [found, directory.entries, options.hidden, sort]);
  const chosen = entries.filter((e) => selected.has(e.id));

  const open = (entry: FsEntry) => {
    if (inTrash) return;
    if (entry.kind === 'directory') go(entry.path);
    else void openPath(entry.path);
  };

  const pick = (entry: FsEntry, e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
    if (e.shiftKey && anchor.current) {
      const from = entries.findIndex((x) => x.id === anchor.current), to = entries.indexOf(entry);
      setSelected(new Set(entries.slice(Math.min(from, to), Math.max(from, to) + 1).map((x) => x.id)));
      return;
    }
    anchor.current = entry.id;
    setSelected((s) => {
      if (!(e.ctrlKey || e.metaKey)) return new Set([entry.id]);
      const next = new Set(s);
      if (!next.delete(entry.id)) next.add(entry.id);
      return next;
    });
  };

  const restore = (list: FsEntry[]) => void restoreFromTrash(list);
  const destroy = (list: FsEntry[]) => win.ask({
    title: list.length === 1 ? `Delete “${list[0]!.name}” forever?` : `Delete ${list.length} items forever?`, body: 'This cannot be undone.', confirm: 'Delete', tone: 'danger',
    submit: async () => { for (const e of list) await vfs().remove(e.path, { recursive: true }); },
  });
  const emptyTrash = () => win.ask({ title: 'Empty the trash?', body: 'Everything in it will be permanently deleted. This cannot be undone.', confirm: 'Empty trash', tone: 'danger', submit: () => vfs().emptyTrash() });

  const entryMenu = (list: FsEntry[]): (MenuItem | false)[] => inTrash
    ? [{ label: 'Restore', disabled: path !== TRASH, run: () => restore(list) }, { label: 'Delete forever…', danger: true, run: () => void destroy(list) }]
    : fileMenu(win.id, list, open);

  const folderMenu = (): (MenuItem | false)[] => inTrash
    ? [{ label: 'Empty trash…', danger: true, disabled: !directory.entries.length, run: () => void emptyTrash() }]
    : [
      { label: 'New folder…', icon: FolderPlus, run: () => void createEntry(win.id, path, 'directory') },
      { label: 'New file…', icon: FileText, run: () => void createEntry(win.id, path, 'file') },
      { label: 'Import from computer…', icon: Upload, run: () => upload.current?.click() },
      { label: 'Paste', hint: 'Ctrl+V', disabled: !useClipboard.getState().paths.length, run: () => void paste(path) },
      { label: last ? `Undo ${last[0]!.toLowerCase()}${last.slice(1)}` : 'Undo', icon: Undo2, hint: 'Ctrl+Z', disabled: !last, run: () => void reverseFiles('undo') },
      'separator',
      { label: 'Open in Terminal', icon: SquareTerminal, run: () => void launch('terminal', { cwd: path }) },
      { label: 'New window', run: () => void launch('files', { path }) },
      'separator',
      { label: 'Show hidden files', hint: 'Ctrl+H', checked: options.hidden, run: () => setOptions((o) => ({ ...o, hidden: !o.hidden })) },
      { label: 'Show details', hint: 'Ctrl+I', checked: options.details, run: () => setOptions((o) => ({ ...o, details: !o.details })) },
    ];

  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.target as Element).closest('input')) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const paths = chosen.map((x) => x.path);
    const index = entries.findIndex((x) => selected.has(x.id));
    const perRow = options.view === 'list' ? 1 : countColumns(pane.current);
    const move = { ArrowDown: perRow, ArrowUp: -perRow, ArrowRight: options.view === 'grid' ? 1 : 0, ArrowLeft: options.view === 'grid' ? -1 : 0 }[e.key];
    if (e.altKey && e.key === 'ArrowLeft') step(-1);
    else if (e.altKey && e.key === 'ArrowRight') step(1);
    else if ((e.altKey && e.key === 'ArrowUp') || e.key === 'Backspace') go(dirname(path));
    else if (move && entries.length) {
      const next = entries[index < 0 ? 0 : Math.min(entries.length - 1, Math.max(0, index + move))]!;
      pick(next, { ctrlKey: false, metaKey: false, shiftKey: false });
      pane.current?.querySelector(`[data-entry="${next.id}"]`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') chosen.forEach(open);
    else if (e.key === 'Escape') setSelected(new Set());
    else if (e.key === 'F2' && chosen.length === 1 && !inTrash) void renameEntry(win.id, paths[0]!);
    else if (e.key === 'Delete' && chosen.length) void (inTrash ? destroy(chosen) : moveToTrash(paths));
    else if (ctrl && e.key === 'a') setSelected(new Set(entries.map((x) => x.id)));
    else if (ctrl && e.key === 'h') setOptions((o) => ({ ...o, hidden: !o.hidden }));
    else if (ctrl && e.key === 'f') setQuery('');
    else if (ctrl && e.key === 'i') setOptions((o) => ({ ...o, details: !o.details }));
    else if (ctrl && e.key.toLowerCase() === 'z') void reverseFiles(e.shiftKey ? 'redo' : 'undo');
    else if (ctrl && e.key === 'y') void reverseFiles('redo');
    else if (e.key === ' ' && chosen.length && !(e.target as Element).closest('button')) showQuickLook(chosen, entries);
    else if (ctrl && e.key === 'c' && chosen.length) useClipboard.setState({ paths, mode: 'copy' });
    else if (ctrl && e.key === 'x' && chosen.length && !inTrash) useClipboard.setState({ paths, mode: 'cut' });
    else if (ctrl && e.key === 'v' && !inTrash) void paste(path);
    else return;
    e.preventDefault();
  };

  const accepts = (e: DragEvent) => (hasDraggedPaths(e) || hasHostFiles(e)) && path !== TRASH;
  const dropInto = (e: DragEvent, dir: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDropping(false);
    if (hasHostFiles(e)) void importFiles([...e.dataTransfer.files], dir);
    else if (dir === TRASH) void moveToTrash(readDraggedPaths(e));
    else void transfer(readDraggedPaths(e), dir, e.ctrlKey ? 'copy' : 'move');
  };

  /** The item an event happened on. One set of handlers serves the whole folder, however large. */
  const hit = (e: { target: EventTarget }): FsEntry | undefined => {
    const id = (e.target as Element).closest<HTMLElement>('[data-entry]')?.dataset.entry;
    return id === undefined ? undefined : entries.find((x) => x.id === id);
  };
  const folderAt = (e: DragEvent) => { const entry = hit(e); return entry?.kind === 'directory' && !inTrash ? entry : undefined; };

  const bytes = chosen.reduce((sum, e) => sum + e.size, 0);
  return (
    <div className="flex h-full" onKeyDown={onKeyDown}>
      <HeaderBar>
        {win.compact && <IconButton label="Places" icon={Menu} active={sidebar} onClick={() => setSidebar(!sidebar)} />}
        <div className="flex">
          <IconButton label="Back" icon={ArrowLeft} disabled={trail.at === 0} onClick={() => step(-1)} />
          <IconButton label="Forward" icon={ArrowRight} disabled={trail.at === trail.paths.length - 1} onClick={() => step(1)} />
          {!win.compact && <IconButton label="Up" icon={ArrowUp} disabled={path === '/'} onClick={() => go(dirname(path))} />}
        </div>
        {query === null ? <Breadcrumbs path={path} onGo={go} /> : (
          <span className="relative flex min-w-0 flex-1 items-center" data-no-drag>
            <input autoFocus className="field w-full" placeholder={`Search in ${placeName(path)}`} aria-label="Search files" value={query} spellCheck={false}
              onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setQuery(null); pane.current?.focus(); } }} />
          </span>
        )}
        <IconButton label={query === null ? 'Search' : 'Close search'} icon={query === null ? Search : X} onClick={() => setQuery(query === null ? '' : null)} />
        <IconButton label={options.view === 'grid' ? 'List view' : 'Grid view'} icon={options.view === 'grid' ? List : LayoutGrid} onClick={() => setOptions((o) => ({ ...o, view: o.view === 'grid' ? 'list' : 'grid' }))} />
        {!win.compact && <IconButton label="Details" icon={Info} className="@max-xl:hidden" active={options.details} onClick={() => setOptions((o) => ({ ...o, details: !o.details }))} />}
        <IconButton label="Folder actions" icon={Menu} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, folderMenu(), 'Folder actions')} className={win.compact ? 'hidden' : ''} />
      </HeaderBar>

      <nav aria-label="Places" className={cx('w-44 shrink-0 content-start gap-0.5 overflow-auto border-r border-line bg-raised/60 p-2', win.compact ? (sidebar ? 'absolute inset-y-0 z-20 grid bg-raised shadow-2xl' : 'hidden') : 'grid')}>
        {PLACES.map((p) => (
          <button key={p.path} type="button" aria-current={p.path === path ? 'page' : undefined} onClick={() => go(p.path)}
            onDragOver={(e) => { if (hasDraggedPaths(e) || (hasHostFiles(e) && p.path !== TRASH)) e.preventDefault(); }} onDrop={(e) => dropInto(e, p.path)}
            className={cx('flex h-8 items-center gap-2.5 rounded-control px-2.5 text-left', p.path === path ? 'bg-accent-soft text-ink' : 'text-dim hover:bg-white/6 hover:text-ink')}>
            <p.icon size={16} strokeWidth={1.8} className={p.path === path ? 'text-accent-text' : ''} /><span className="truncate">{p.name}</span>
          </button>
        ))}
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        {inTrash && directory.entries.length > 0 && (
          <div className="flex items-center gap-2 border-b border-line bg-raised px-3 py-2 text-dim">
            <span className="mr-auto">Items stay here until you empty the trash.</span>
            <Button disabled={!chosen.length || path !== TRASH} onClick={() => restore(chosen)}>Restore</Button>
            <Button tone="danger" onClick={() => void emptyTrash()}>Empty trash…</Button>
          </div>
        )}
        <div ref={pane} role="listbox" aria-multiselectable aria-label={`Contents of ${placeName(path)}`} tabIndex={0} data-quiet-focus
          className={cx('relative min-h-0 flex-1 overflow-auto outline-none', dropping && 'bg-accent-soft')}
          onPointerDown={(e) => {
            const entry = hit(e);
            if (!entry) { if (!(e.target as Element).closest('button')) setSelected(new Set()); }
            else if (e.button === 0 && !(selected.has(entry.id) && !e.ctrlKey && !e.shiftKey)) pick(entry, e);
          }}
          onClick={(e: MouseEvent) => {
            const entry = hit(e);
            if (!entry) return;
            if (isTap(e)) open(entry);
            else if (!e.ctrlKey && !e.shiftKey && !e.metaKey) pick(entry, e);
          }}
          onDoubleClick={(e) => { const entry = hit(e); if (entry) open(entry); }}
          onContextMenu={(e) => {
            const entry = hit(e);
            if (!entry) return openMenu(e, folderMenu(), 'Folder menu');
            const group = selected.has(entry.id) ? chosen : [entry];
            if (group.length === 1) setSelected(new Set([entry.id]));
            openMenu(e, entryMenu(group), entry.name);
          }}
          onDragStart={(e) => { const entry = hit(e); if (entry) startPathDrag(e, selected.has(entry.id) ? chosen.map((x) => x.path) : [entry.path]); }}
          onDragOver={(e) => {
            const over = folderAt(e);
            if (over && (hasDraggedPaths(e) || hasHostFiles(e))) { e.preventDefault(); setDropping(false); } else if (accepts(e)) { e.preventDefault(); setDropping(true); }
          }}
          onDragLeave={() => setDropping(false)}
          onDrop={(e) => { const over = folderAt(e); if (over) dropInto(e, over.path); else if (accepts(e)) dropInto(e, path); }}>
          {directory.error ? (
            <EmptyState icon={FolderOpen} title="This folder is not available"><p>{directory.error.reason}</p><Button onClick={() => go(HOME)}>Go to Home</Button></EmptyState>
          ) : directory.loading && !entries.length ? <div className="grid h-full place-items-center"><Spinner /></div>
            : !entries.length ? (
              <EmptyState icon={inTrash ? Trash2 : query ? Search : FolderOpen} title={query ? `No files match “${query}”` : inTrash ? 'Trash is empty' : 'This folder is empty'}>
                {!query && !inTrash && <><p>Drop files here to import them from your computer.</p><Button icon={Upload} onClick={() => upload.current?.click()}>Import files</Button></>}
              </EmptyState>
            ) : options.view === 'grid' ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(6.6rem,1fr))] content-start gap-1 p-3">
                {entries.map((e) => <GridItem key={e.id} entry={e} selected={selected.has(e.id)} draggable={!inTrash} match={lines?.get(e.id)} />)}
              </div>
            ) : <Rows entries={entries} selected={selected} sort={sort} onSort={(key) => setSort((s) => ({ key, down: s.key === key ? !s.down : key !== 'name' }))} draggable={!inTrash} lines={lines} compact={win.compact} />}
        </div>
        <footer className="flex h-7 shrink-0 items-center gap-2 border-t border-line px-3 text-xs text-dim" aria-live="polite">
          {chosen.length === 1 ? <span className="truncate">{chosen[0]!.name}, {chosen[0]!.kind === 'directory' ? 'folder' : formatBytes(bytes)}</span>
            : chosen.length ? `${chosen.length} selected${bytes ? `, ${formatBytes(bytes)}` : ''}` : plural(entries.length, 'item')}
          {options.hidden && <span className="ml-auto flex items-center gap-1"><Eye size={12} />Hidden files shown</span>}
        </footer>
      </div>
      {options.details && !win.compact && <Details entry={chosen.length === 1 ? chosen[0] : undefined} count={chosen.length} bytes={bytes} />}
      <input ref={upload} type="file" multiple hidden onChange={(e) => { void importFiles([...(e.target.files ?? [])], path); e.target.value = ''; }} />
    </div>
  );
}

const countColumns = (el: HTMLElement | null) => {
  const grid = el?.querySelector('.grid');
  return grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 1;
};

interface Found { names: FsEntry[] | null; /** The matching line, for files found by what is inside them. */ lines?: Map<string, string> }
const NOTHING: Found = { names: null };
/** Names first, at once. Files that contain the text follow after a pause in the typing. */
function useSearchResults(query: string | null, path: string): Found {
  const [results, setResults] = useState<Found>(NOTHING);
  const q = query?.trim() ?? '';
  useEffect(() => {
    if (!q) return setResults(NOTHING);
    const stop = new AbortController();
    const names = vfs().search(q, path, 200).catch(() => []);
    void names.then((list) => { if (!stop.signal.aborted) setResults({ names: list }); });
    const timer = q.length < 3 ? undefined : setTimeout(() => void Promise.all([names, vfs().searchText(q, path, { limit: 50, signal: stop.signal })]).then(([list, matches]) => {
      if (stop.signal.aborted) return;
      const known = new Set(list.map((e) => e.id));
      const inside = matches.filter((m) => !known.has(m.entry.id));
      setResults({ names: [...list, ...inside.map((m) => m.entry)], lines: new Map(inside.map((m) => [m.entry.id, `Line ${m.line}: ${m.text}`])) });
    }, () => undefined), 200);
    return () => { stop.abort(); clearTimeout(timer); };
  }, [q, path]);
  return q ? results : NOTHING;
}

function Breadcrumbs({ path, onGo }: { path: string; onGo: (path: string) => void }) {
  const inHome = path === HOME || isInside(path, HOME);
  const root = inHome ? HOME : '/';
  const rest = segments(path).slice(segments(root).length);
  const crumbs = [{ name: inHome ? 'Home' : 'Virtual disk', path: root }, ...rest.map((name, i) => ({ name: name === '.trash' ? 'Trash' : name, path: `${root === '/' ? '' : root}/${rest.slice(0, i + 1).join('/')}` }))];
  return (
    <ol aria-label="Current folder" className="flex min-w-0 flex-1 items-center overflow-hidden">
      {crumbs.map((c, i) => {
        const current = i === crumbs.length - 1;
        return (
          <li key={c.path} className={cx('flex min-w-0 items-center', current ? 'shrink' : 'shrink-[3]')}>
            {i > 0 && <span className="px-0.5 text-faint">/</span>}
            <button type="button" aria-current={current ? 'location' : undefined} onClick={() => onGo(c.path)} className={cx('truncate rounded-control px-1.5 py-1 hover:bg-white/8', current ? 'font-semibold' : 'text-dim')}>{c.name}</button>
          </li>
        );
      })}
    </ol>
  );
}

interface ItemProps { entry: FsEntry; selected: boolean; draggable: boolean; match?: string }
/** Memoized, and skipped by the browser while scrolled out of view, so a large folder stays quick. */
const GridItem = memo(({ entry, selected, draggable, match }: ItemProps) => {
  const cut = useClipboard((s) => s.mode === 'cut' && s.paths.includes(entry.path));
  return (
    <div data-entry={entry.id} role="option" aria-selected={selected} draggable={draggable} title={match ?? entry.name}
      className={cx('flex flex-col items-center gap-1.5 rounded-lg px-1.5 pt-3 pb-2 text-center [content-visibility:auto] [contain-intrinsic-size:auto_6.5rem]', selected ? 'bg-accent-soft' : 'hover:bg-white/5', cut && 'opacity-45')}>
      <FileIcon entry={entry} size={54} />
      <span className={cx('line-clamp-2 max-w-full rounded px-1 text-xs leading-snug break-words', selected && 'text-ink')}>{entry.name}</span>
      {match && <span className="line-clamp-2 max-w-full px-1 text-2xs break-words text-dim">{match}</span>}
    </div>
  );
});

function Rows({ entries, selected, sort, onSort, draggable, lines, compact }: { entries: FsEntry[]; selected: ReadonlySet<string>; sort: { key: SortKey; down: boolean }; onSort: (key: SortKey) => void; draggable: boolean; lines?: Map<string, string>; compact: boolean }) {
  const h24 = useSettings((s) => s.clock24h);
  const cols = compact ? 'grid-cols-[1fr_5rem]' : 'grid-cols-[1fr_7rem_5.5rem_7rem]';
  const head = (key: SortKey, label: string, right = false) => (
    <button type="button" onClick={() => onSort(key)} className={cx('truncate py-1.5 hover:text-ink', right ? 'text-right' : 'text-left')}>
      {label}{sort.key === key && <span aria-label={sort.down ? 'descending' : 'ascending'}>{sort.down ? ' ↓' : ' ↑'}</span>}
    </button>
  );
  return (
    <div className="min-w-0 pb-2">
      <div className={cx('sticky top-0 z-10 grid gap-3 border-b border-line bg-surface px-4 text-xs text-dim', cols)}>
        {head('name', 'Name')}{!compact && <span className="py-1.5">Type</span>}{head('size', 'Size', true)}{!compact && head('modifiedAt', 'Modified', true)}
      </div>
      {entries.map((e) => <RowItem key={e.id} entry={e} selected={selected.has(e.id)} draggable={draggable} match={lines?.get(e.id)} compact={compact} cols={cols} h24={h24} />)}
    </div>
  );
}

const RowItem = memo(({ entry: e, selected, draggable, match, compact, cols, h24 }: ItemProps & { compact: boolean; cols: string; h24: boolean }) => (
  <div data-entry={e.id} role="option" aria-selected={selected} draggable={draggable} title={match}
    className={cx('mx-1.5 grid h-8 items-center gap-3 rounded-control px-2.5 [content-visibility:auto] [contain-intrinsic-size:auto_2rem]', cols, selected ? 'bg-accent-soft' : 'hover:bg-white/5')}>
    <span className="flex min-w-0 items-center gap-2.5"><FileIcon entry={e} size={21} className="shrink-0" /><span className="truncate">{e.name}</span>{match && <span className="min-w-0 flex-1 truncate text-xs text-dim">{match}</span>}</span>
    {!compact && <span className="truncate text-dim">{describeType(e)}</span>}
    <span className="text-right text-dim tabular-nums">{e.kind === 'directory' ? '' : formatBytes(e.size)}</span>
    {!compact && <span className="truncate text-right text-dim tabular-nums">{formatModified(e.modifiedAt, h24)}</span>}
  </div>
));

function Details({ entry, count, bytes }: { entry?: FsEntry; count: number; bytes: number }) {
  const h24 = useSettings((s) => s.clock24h);
  const facts: [string, string][] = entry ? [
    ['Kind', describeType(entry)], ...(entry.kind === 'file' ? [['Size', formatBytes(entry.size)] as [string, string]] : []),
    ['Modified', formatModified(entry.modifiedAt, h24)], ['Created', formatModified(entry.createdAt, h24)], ['Where', dirname(entry.trashedFrom ?? entry.path).replace(HOME, '~')],
  ] : [];
  return (
    <aside aria-label="Details" className="flex w-60 shrink-0 flex-col border-l border-line bg-raised/60">
      {!entry ? <p className="m-auto p-5 text-center text-dim">{count ? `${count} selected, ${formatBytes(bytes)}` : 'Select a file to see what is in it'}</p> : <>
        <div className="relative h-52 shrink-0 overflow-hidden border-b border-line text-[0.7rem] [&_*]:!max-w-full"><Part name="look">{({ Preview }) => <Preview key={entry.id} entry={entry} />}</Part></div>
        <div className="min-h-0 overflow-auto p-4">
          <h2 className="mb-3 text-base font-semibold break-words">{entry.name}</h2>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">{facts.map(([k, v]) => <div key={k} className="contents"><dt className="text-dim">{k}</dt><dd className="selectable text-right break-words">{v}</dd></div>)}</dl>
          {entry.kind === 'file' && !entry.trashedFrom && <Button icon={History} className="mt-4 w-full" onClick={() => showHistory(entry.path)}>Version history</Button>}
        </div>
      </>}
    </aside>
  );
}
