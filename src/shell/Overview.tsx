import { Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { APPS, getApp, searchApps } from '@/apps/registry';
import type { AppManifest } from '@/apps/types';
import { displayPath, dirname } from '@/fs/path';
import type { FsEntry } from '@/fs/types';
import { vfs } from '@/system/filesystem';
import { launch, openPath } from '@/system/launch';
import { useSettings } from '@/system/settings';
import { FileIcon } from '@/ui/FileIcon';
import { cx } from '@/ui/cx';
import { openMenu } from '@/ui/menu';
import { effectiveRect, windowsOn } from '@/wm/core';
import { useWm, wmActions } from '@/wm/store';
import { setPinned } from './Dock';
import { shell, useShell } from './state';
import { useOverviewSlots } from './WindowLayer';

export function Overview() {
  const mode = useShell((s) => s.overview);
  return mode === 'closed' ? null : <OpenOverview mode={mode} />;
}

function OpenOverview({ mode }: { mode: 'windows' | 'apps' }) {
  const query = useShell((s) => s.query);
  const area = useWm((s) => s.area);
  const input = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState(0);
  const { results, searching } = useSearch(query);
  /** Enter came before there was anything to run. */
  const entered = useRef(false);

  useEffect(() => input.current?.focus(), [mode]);
  useEffect(() => { setSelected(0); entered.current = false; }, [query]);
  useEffect(() => {
    if (searching || !entered.current) return;
    entered.current = false;
    results[0]?.run();
  }, [searching, results]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (query) shell.set({ query: '' });
      else shell.closeOverview();
    } else if (query && e.key === 'Enter' && e.target === input.current) {
      e.preventDefault();
      if (results[selected]) results[selected].run();
      else entered.current = searching;
    } else if (query && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && results.length) {
      e.preventDefault();
      setSelected((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
    }
  };

  return (
    <div role="dialog" aria-label="Activities" className="contents" onKeyDown={onKeyDown}>
      <div className="fixed inset-0 z-20 animate-fade bg-void/72 backdrop-blur-xl" onPointerDown={() => shell.closeOverview()} />
      <div className="pointer-events-none fixed z-30 flex flex-col items-center" style={{ left: area.x, top: area.y, width: area.width, height: area.height }}>
        <label className="pointer-events-auto mt-4 flex h-10 w-[min(25rem,calc(100%-2rem))] animate-rise items-center gap-2.5 rounded-full bg-white/10 px-4 ring-accent focus-within:bg-white/13 focus-within:ring-2">
          <Search size={16} className="text-dim" />
          <input ref={input} value={query} onChange={(e) => shell.set({ query: e.target.value })} placeholder="Search apps and files" aria-label="Search apps and files" spellCheck={false}
            role="combobox" aria-expanded={Boolean(query)} aria-controls="search-results" aria-activedescendant={query && results.length ? `result-${selected}` : undefined}
            data-quiet-focus className="w-full bg-transparent text-base outline-none placeholder:text-dim" />
        </label>
        {query ? <Results items={results} selected={selected} query={query} searching={searching} /> : (
          <>
            <WorkspaceStrip />
            {mode === 'apps' ? <AppGrid /> : <WindowTargets />}
          </>
        )}
      </div>
    </div>
  );
}

// ── Search ───────────────────────────────────────────────────────────────────

interface Result { key: string; title: string; detail: string; icon: React.ReactNode; run: () => void }

function useSearch(query: string): { results: Result[]; searching: boolean } {
  const q = query.trim().toLowerCase();
  const [found, setFound] = useState<{ q: string; files: FsEntry[] }>({ q: '', files: [] });
  useEffect(() => {
    let stale = false;
    const done = (files: FsEntry[]) => { if (!stale) setFound({ q, files }); };
    if (!q) done([]);
    else vfs().search(q, undefined, 8).then(done, () => done([]));
    return () => { stale = true; };
  }, [q]);
  const results = useMemo(() => [
    ...searchApps(q).map((app): Result => ({ key: app.id, title: app.name, detail: app.description, icon: <app.icon size={32} />, run: () => void launch(app.id) })),
    // Until the search for this text finishes, keep what still matches from the last one.
    ...found.files.filter((f) => f.name.toLowerCase().includes(q)).map((f): Result => ({ key: f.path, title: f.name, detail: displayPath(dirname(f.path)), icon: <FileIcon entry={f} size={32} />, run: () => { shell.closeOverview(); void openPath(f.path); } })),
  ], [q, found]);
  return { results, searching: found.q !== q };
}

function Results({ items, selected, query, searching }: { items: Result[]; selected: number; query: string; searching: boolean }) {
  useEffect(() => { document.getElementById(`result-${selected}`)?.scrollIntoView({ block: 'nearest' }); }, [selected]);
  if (!items.length) return searching ? null : <p role="status" className="mt-14 text-base text-dim">Nothing matches “{query}”</p>;
  return (
    <ul id="search-results" role="listbox" aria-label="Results" className="pointer-events-auto mt-5 grid w-[min(34rem,calc(100%-2rem))] animate-rise gap-0.5 overflow-auto pb-6">
      {items.map((r, i) => (
        <li key={r.key} id={`result-${i}`} role="option" aria-selected={i === selected} onClick={r.run}
          className={cx('flex items-center gap-3.5 rounded-lg px-3 py-2', i === selected ? 'bg-white/14' : 'hover:bg-white/7')}>
          {r.icon}<span className="min-w-0 flex-1"><span className="block truncate text-base font-medium">{r.title}</span><span className="block truncate text-dim">{r.detail}</span></span>
          {i === selected && <kbd className="text-2xs text-faint">Enter</kbd>}
        </li>
      ))}
    </ul>
  );
}

// ── Apps ─────────────────────────────────────────────────────────────────────

function AppGrid() {
  return (
    <ul aria-label="All apps" className="pointer-events-auto grid w-[min(52rem,100%)] flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] content-start gap-x-2 gap-y-4 overflow-auto px-5 pt-6 pb-8">
      {APPS.filter((a) => !a.hidden).map((app, i) => <AppTile key={app.id} app={app} index={i} />)}
    </ul>
  );
}

function AppTile({ app, index }: { app: AppManifest; index: number }) {
  const pinned = useSettings((s) => s.pinned.includes(app.id));
  return (
    <li className="animate-rise" style={{ animationDelay: `${index * 16}ms` }}>
      <button type="button" title={app.description} onClick={() => launch(app.id)}
        onContextMenu={(e) => openMenu(e, [
          { label: 'Open', run: () => void launch(app.id) },
          { label: pinned ? 'Unpin from dock' : 'Pin to dock', run: () => setPinned(app.id, !pinned) },
        ], app.name)}
        className="group flex w-full flex-col items-center gap-2 rounded-xl px-2 py-3.5 transition-colors hover:bg-white/9">
        <span className="transition-transform duration-150 group-active:scale-92"><app.icon size={66} /></span>
        <span className="max-w-full truncate font-medium">{app.name}</span>
      </button>
    </li>
  );
}

// ── Windows and workspaces ───────────────────────────────────────────────────

const workspaceAt = (x: number, y: number): number | null => {
  const hit = document.elementsFromPoint(x, y).map((el) => el.closest<HTMLElement>('[data-workspace]')).find(Boolean);
  return hit ? Number(hit.dataset.workspace) : null;
};

/** Click targets laid exactly over the live, scaled-down windows beneath. */
function WindowTargets() {
  const slots = useOverviewSlots();
  const windows = useWm((s) => s.windows);
  const drag = useShell((s) => s.overviewDrag);
  const area = useWm((s) => s.area);
  const entries = Object.entries(slots);

  const start = (id: string) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - e.clientX, dy = ev.clientY - e.clientY;
      moved ||= Math.hypot(dx, dy) > 6;
      if (moved) shell.set({ overviewDrag: { id, dx, dy } });
    };
    const end = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      shell.set({ overviewDrag: null });
      if (!moved || ev.type !== 'pointerup') return;
      el.dataset.dragged = 'true';
      const target = workspaceAt(ev.clientX, ev.clientY);
      if (target !== null) wmActions.sendToWorkspace(id, target);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  };

  if (!entries.length) return <p className="m-auto animate-fade pb-24 text-base text-dim">No open windows on this workspace</p>;
  return (
    <ul aria-label="Open windows" className="contents">
      {entries.map(([id, r]) => {
        const w = windows[id]!;
        const Icon = getApp(w.appId)!.icon;
        const lifted = drag?.id === id;
        return (
          <li key={id} className="group pointer-events-auto fixed" style={{ left: r.x, top: r.y, width: r.width, height: r.height, opacity: lifted ? 0 : 1 }}>
            <button type="button" aria-label={`Switch to ${w.title}`} className="absolute inset-0 touch-none rounded-lg ring-accent transition-shadow group-hover:ring-3"
              onPointerDown={start(id)}
              onClick={(e) => {
                if (e.currentTarget.dataset.dragged) { delete e.currentTarget.dataset.dragged; return; }
                shell.closeOverview();
                wmActions.focus(id);
              }} />
            <span className="pointer-events-none absolute -bottom-4 left-1/2 flex max-w-[min(94%,18rem)] -translate-x-1/2 animate-fade items-center gap-2 rounded-full bg-overlay px-3 py-1 font-medium shadow-lg ring-1 ring-line">
              <Icon size={16} /><span className="truncate">{w.title}</span>
            </span>
            <button type="button" aria-label={`Close ${w.title}`} onClick={async () => { if (wmActions.isGuarded(id)) shell.closeOverview(); await wmActions.close(id); }}
              className="absolute -top-2.5 -right-2.5 grid size-7 place-items-center rounded-full bg-overlay opacity-0 shadow-lg ring-1 ring-line-strong transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-danger-fill pointer-coarse:opacity-100">
              <X size={14} />
            </button>
          </li>
        );
      })}
      {drag && <li aria-hidden className="pointer-events-none fixed inset-x-0 text-center text-dim" style={{ top: area.y + 176 }}>Drop on a workspace to move the window there</li>}
    </ul>
  );
}

function WorkspaceStrip() {
  const { workspace, workspaceCount, windows, order, area, compact } = useWm();
  const dragging = useShell((s) => s.overviewDrag !== null);
  const [over, setOver] = useState<number | null>(null);
  const height = compact ? 58 : 78;
  const scale = height / area.height;

  useEffect(() => {
    if (!dragging) { setOver(null); return; }
    const move = (e: PointerEvent) => setOver(workspaceAt(e.clientX, e.clientY));
    addEventListener('pointermove', move);
    return () => removeEventListener('pointermove', move);
  }, [dragging]);

  return (
    <div role="group" aria-label="Workspaces" className="pointer-events-auto mt-4 flex max-w-full animate-rise gap-3 overflow-x-auto p-1">
      {Array.from({ length: workspaceCount }, (_, i) => {
        const list = windowsOn({ windows, order }, i).filter((w) => !w.minimized);
        return (
          <button key={i} type="button" data-workspace={i} aria-current={i === workspace} onClick={() => (i === workspace ? shell.closeOverview() : wmActions.switchWorkspace(i))}
            aria-label={`Workspace ${i + 1}, ${list.length ? `${list.length} open` : 'empty'}`} title={`Workspace ${i + 1}`}
            className={cx('relative shrink-0 overflow-hidden rounded-md bg-white/8 ring-2 transition-[box-shadow,background]', i === workspace ? 'ring-accent' : 'ring-white/10 hover:ring-white/30', over === i && 'bg-accent-soft ring-accent')}
            style={{ width: area.width * scale, height }}>
            {list.map((w) => {
              const r = effectiveRect({ area, compact }, w);
              const Icon = getApp(w.appId)!.icon;
              return (
                <span key={w.id} className="absolute grid place-items-center rounded-[3px] bg-overlay ring-1 ring-white/16"
                  style={{ left: (r.x - area.x) * scale, top: (r.y - area.y) * scale, width: r.width * scale, height: r.height * scale }}>
                  <Icon size={Math.min(20, r.height * scale * 0.6)} />
                </span>
              );
            })}
          </button>
        );
      })}
    </div>
  );
}
