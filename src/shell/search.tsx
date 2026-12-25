import { AppWindow, Calculator, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { evaluate, formatResult } from '@/apps/calculator/evaluate';
import { getApp, searchApps } from '@/apps/registry';
import { displayPath, dirname } from '@/fs/path';
import type { FsEntry } from '@/fs/types';
import type { TextMatch } from '@/fs/vfs';
import { usePart } from '@/lib/parts';
import { vfs } from '@/system/filesystem';
import { launch, openPath } from '@/system/launch';
import { flash } from '@/system/notifications';
import { FileIcon } from '@/ui/FileIcon';
import { useWm, wmActions } from '@/wm/store';
import { performAloud } from './perform';
import { shell } from './state';

export interface Result { key: string; group: string; title: string; detail: string; icon: ReactNode; run: () => void }

/**
 * How well `title`, or failing that `keywords`, answers a search: every word typed has to begin a
 * word there. 0 means not at all.
 */
export function rank(query: string, title: string, keywords = ''): number {
  const words = query.split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const has = (text: string) => { const parts = text.toLowerCase().split(/[^\p{L}\p{N}-]+/u); return words.map((w) => parts.some((p) => p.startsWith(w))); };
  const inTitle = has(title);
  if (title.toLowerCase().startsWith(query)) return 4;
  if (inTitle.every(Boolean)) return 3;
  const inKeywords = has(keywords);
  return words.every((_, i) => inTitle[i] || inKeywords[i]) ? (inTitle.some(Boolean) ? 2 : 1) : 0;
}

/** The answer to a sum typed into search, or null if it is not one. */
export function sum(query: string): string | null {
  if (!/^[\d\s.,+\-*/^()%×÷−π√=]+$/.test(query) || !/\d/.test(query) || !/[+\-*/^%×÷−√]/.test(query.replace(/^\s*[-−]/, ''))) return null;
  try { return formatResult(evaluate(query.replace(/,/g, '').replace(/=\s*$/, ''))); } catch { return null; }
}

const PATIENCE = 2000;
const files = 'Files';
const fileResult = (f: FsEntry, group: string, detail: string): Result => ({ key: f.path, group, title: f.name, detail, icon: <FileIcon entry={f} size={32} />, run: () => { shell.closeOverview(); void openPath(f.path); } });

export function useSearch(query: string): { results: Result[]; searching: boolean } {
  const q = query.trim().toLowerCase();
  const [found, setFound] = useState<{ q: string; files: FsEntry[] }>({ q: '', files: [] });
  const [inside, setInside] = useState<{ q: string; matches: TextMatch[] }>({ q: '', matches: [] });
  const names = useRef<{ wanted: string | null; busy: boolean }>({ wanted: null, busy: false });
  useEffect(() => {
    const job = names.current;
    job.wanted = q;
    // One walk through the disk at a time. Letters typed meanwhile need only the last of theirs.
    if (!job.busy) void (async () => {
      job.busy = true;
      for (let at: string | null = null; job.wanted !== null && job.wanted !== at;) {
        at = job.wanted;
        const files = at ? await vfs().search(at, undefined, 8).catch(() => []) : [];
        if (job.wanted === at) setFound({ q: at, files });
      }
      job.busy = false;
    })();
    return () => { job.wanted = null; };
  }, [q]);
  useEffect(() => {
    const stop = new AbortController();
    // Reading files is the slow part, so it waits for a pause in the typing.
    const timer = q.length < 3 ? undefined : setTimeout(() => {
      vfs().searchText(q, undefined, { limit: 6, signal: stop.signal }).then((matches) => { if (!stop.signal.aborted) setInside({ q, matches }); }, () => undefined);
    }, 150);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [q]);

  // Usually loaded long before. If not, what ranks below actions waits for them, for a moment at most:
  // the first result must not change between reading it and pressing Enter.
  const { part: actions, error } = usePart('actions');
  const [late, setLate] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setLate(true), PATIENCE); return () => clearTimeout(timer); }, []);
  const settled = Boolean(actions ?? error) || late;

  const results = useMemo((): Result[] => {
    if (!q) return [];
    const answer = sum(q);
    const { windows, order } = useWm.getState();
    const named = found.files.filter((f) => f.name.toLowerCase().includes(q));
    const paths = new Set(named.map((f) => f.path));
    const first: Result[] = [
      ...(answer === null ? [] : [{ key: 'sum', group: 'Answer', title: answer, detail: 'Press Enter to copy', icon: <Calculator size={22} className="text-accent-text" />, run: () => { shell.closeOverview(); void navigator.clipboard.writeText(answer).then(() => flash(`Copied ${answer}`), () => undefined); } }]),
      ...searchApps(q).map((app): Result => ({ key: app.id, group: 'Apps', title: app.name, detail: app.description, icon: <app.icon size={32} />, run: () => void launch(app.id) })),
      ...order.map((id) => windows[id]!).filter((w) => !w.closing && rank(q, w.title, getApp(w.appId)?.name)).slice(-4).reverse().map((w): Result => {
        const Icon = getApp(w.appId)?.icon ?? AppWindow;
        return { key: w.id, group: 'Open windows', title: w.title, detail: `Switch to it on workspace ${w.workspace + 1}`, icon: <Icon size={28} />, run: () => { shell.closeOverview(); wmActions.focus(w.id); } };
      }),
    ];
    if (!settled) return first;
    return [
      ...first,
      ...(actions?.findActions(q) ?? []).map((o): Result => ({ key: `${o.id} ${o.title}`, group: 'Actions', title: o.title, detail: '', icon: <o.icon size={19} strokeWidth={1.8} className="text-accent-text" />, run: () => { shell.closeOverview(); void performAloud(o.id, o.args, 'search'); } })),
      // Until the search for this text finishes, keep what still matches from the last one.
      ...named.map((f) => fileResult(f, files, displayPath(dirname(f.path)))),
      ...inside.matches.filter((m) => inside.q === q && !paths.has(m.entry.path)).map((m) => fileResult(m.entry, 'Inside files', `Line ${m.line}: ${m.text}`)),
      ...(q.includes(' ') && answer === null && found.q === q ? [{ key: 'ask', group: 'Nexo AI', title: `Ask “${query.trim()}”`, detail: '', icon: <Sparkles size={19} strokeWidth={1.8} className="text-accent-text" />, run: () => void launch('nexo-ai', { ask: query.trim() }) }] : []),
    ];
  }, [q, query, found, inside, actions, settled]);
  return { results, searching: found.q !== q || !settled };
}
