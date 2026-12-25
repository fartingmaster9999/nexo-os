import { Search } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { launch } from '@/system/launch';
import { Button } from '@/ui/controls';
import { cx } from '@/ui/cx';
import { useWm } from '@/wm/store';
import { useSearch, type Result } from './search';
import { shell, useShell } from './state';
import { Part } from '@/ui/Part';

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
        <label className="pointer-events-auto mt-4 flex h-10 w-[min(28rem,calc(100%-2rem))] animate-rise items-center gap-2.5 rounded-full bg-white/10 px-4 ring-accent focus-within:bg-white/13 focus-within:ring-2">
          <Search size={16} className="text-dim" />
          <input ref={input} value={query} onChange={(e) => shell.set({ query: e.target.value })} placeholder="Search, calculate or run a command" aria-label="Search" spellCheck={false}
            role="combobox" aria-expanded={Boolean(query)} aria-controls="search-results" aria-activedescendant={query && results.length ? `result-${selected}` : undefined}
            data-quiet-focus className="w-full bg-transparent text-base outline-none placeholder:text-dim" />
        </label>
        {query ? <Results items={results} selected={selected} query={query} searching={searching} /> : (
          <Part name="popups">{(p) => <p.OverviewHome mode={mode} />}</Part>
        )}
      </div>
    </div>
  );
}

// ── Search ───────────────────────────────────────────────────────────────────

function Results({ items, selected, query, searching }: { items: Result[]; selected: number; query: string; searching: boolean }) {
  useEffect(() => { document.getElementById(`result-${selected}`)?.scrollIntoView({ block: 'nearest' }); }, [selected]);
  if (!items.length) {
    return searching ? null : (
      <div role="status" className="pointer-events-auto mt-14 grid justify-items-center gap-3 text-base text-dim">
        <p>Nothing matches “{query}”</p>
        <Button onClick={() => void launch('nexo-ai', { ask: query })}>Ask Nexo AI</Button>
      </div>
    );
  }
  const groups = [...new Set(items.map((r) => r.group))];
  return (
    <div id="search-results" role="listbox" aria-label="Results" className="pointer-events-auto mt-4 w-[min(38rem,calc(100%-2rem))] animate-rise overflow-auto rounded-xl pb-6">
      {groups.map((group) => (
        <div key={group} role="group" aria-label={group} className="mt-2">
          <span aria-hidden className="block px-3 pb-1 text-xs font-medium text-dim">{group}</span>
          {items.map((r, i) => r.group === group && (
            <div key={r.key} id={`result-${i}`} role="option" aria-selected={i === selected} onClick={r.run}
              className={cx('flex items-center gap-3.5 rounded-lg px-3 py-1.5', i === selected ? 'bg-white/14' : 'hover:bg-white/7')}>
              <span className="grid size-8 shrink-0 place-items-center">{r.icon}</span>
              <span className="min-w-0 flex-1"><span className="block truncate text-base font-medium">{r.title}</span>{r.detail && <span className="block truncate text-dim">{r.detail}</span>}</span>
              {i === selected && <kbd className="text-2xs text-dim">Enter</kbd>}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
