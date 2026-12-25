import { ChevronDown, ChevronUp, Columns2, FolderOpen, Menu, Save, Search, X } from 'lucide-react';
import { memo, useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { AppProps } from '@/apps/types';
import { errorText } from '@/fs/errors';
import { HOME, basename, dirname, displayPath } from '@/fs/path';
import { downloadBytes } from '@/system/file-actions';
import { vfs } from '@/system/filesystem';
import { Part } from '@/ui/Part';
import { launch } from '@/system/launch';
import { showHistory } from '@/system/quick-look';
import { storage } from '@/system/settings';
import { HeaderBar, useCloseGuard, useWindow } from '@/system/window-api';
import { FilePicker } from '@/ui/FilePicker';
import { Button, EmptyState, IconButton } from '@/ui/controls';
import { cx } from '@/ui/cx';
import { menuButton } from '@/ui/menu';
import { languageOf, tokenize, type Language, type Token } from './highlight';
import { findAll, indentLines, newLine, toggleComment, type Edit } from './text';

const PREFS = 'nexo.editor';
interface Prefs { wrap: boolean; mono: boolean; numbers: boolean; preview: boolean }
const DEFAULTS: Prefs = { wrap: true, mono: true, numbers: true, preview: false };
const readPrefs = (): Prefs => {
  try { return { ...DEFAULTS, ...(JSON.parse(storage.get(PREFS) ?? '{}') as Partial<Prefs>) }; } catch { return DEFAULTS; }
};
const LARGE = 2_000_000;
/** Line numbers and colors need the text on the page a second time. Beyond this, plain editing is kinder. */
const RICH = 150_000;

export default function EditorApp({ args }: AppProps) {
  const win = useWindow();
  const path = typeof args.path === 'string' ? args.path : null;
  const [text, setText] = useState('');
  const [saved, setSaved] = useState('');
  const [failure, setFailure] = useState('');
  const [message, setMessage] = useState('');
  const [picker, setPicker] = useState<'open' | 'save' | null>(null);
  const [changedOnDisk, setChangedOnDisk] = useState(false);
  const [prefs, setPrefs] = useState(readPrefs);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const area = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [finding, setFinding] = useState(false);
  const loadedPath = useRef<string | null>(null);
  /** Until the file is here, typing would be lost and saving would empty it. */
  const [loading, setLoading] = useState(Boolean(path));
  /** Set while the close dialog waits for "Save as" to finish. */
  const afterSave = useRef<((ok: boolean) => void) | null>(null);
  const dirty = text !== saved;
  const name = path ? basename(path) : 'Untitled';
  const language = languageOf(name);

  const load = async (from: string) => {
    setLoading(true);
    try {
      const { size } = await vfs().stat(from);
      if (size > LARGE) throw new Error('This file is larger than 2 MB, which is more than Text Editor can handle comfortably.');
      const content = await vfs().readText(from);
      setText(content);
      setSaved(content);
      setFailure('');
      setChangedOnDisk(false);
      loadedPath.current = from;
    } catch (error) {
      setFailure(errorText(error));
    }
    setLoading(false);
  };

  useEffect(() => { if (path && loadedPath.current !== path) void load(path); }, [path]); // oxlint-disable-line react-hooks/exhaustive-deps
  useEffect(() => win.setTitle(`${dirty ? '• ' : ''}${name}`), [dirty, name, win.setTitle]); // oxlint-disable-line react-hooks/exhaustive-deps

  // Another app, window or tab may change the file while it is open here.
  const state = useRef({ saved, dirty });
  state.current = { saved, dirty };
  useEffect(() => {
    if (!path) return;
    return vfs().watch(({ paths }) => {
      if (!paths.includes(path)) return;
      vfs().readText(path).then((disk) => {
        if (disk === state.current.saved) return;
        if (state.current.dirty) setChangedOnDisk(true);
        else { setText(disk); setSaved(disk); }
      }, () => undefined);
    });
  }, [path]);

  const write = async (to: string) => {
    const content = text;
    state.current.saved = content; // our own change event is not an outside edit
    await vfs().writeText(to, content);
    loadedPath.current = to;
    setSaved(content);
    setChangedOnDisk(false);
    setMessage('Saved');
    win.setArgs({ path: to });
  };
  const save = async (): Promise<boolean> => {
    if (loading) return false;
    if (!path) {
      setPicker('save');
      return new Promise((resolve) => { afterSave.current = resolve; });
    }
    try {
      await write(path);
      return true;
    } catch (error) {
      setMessage(errorText(error));
      return false;
    }
  };
  const finishPicker = (ok: boolean) => {
    setPicker(null);
    afterSave.current?.(ok);
    afterSave.current = null;
    area.current?.focus();
  };

  useCloseGuard(dirty, async () => {
    const answer = await win.ask({ title: `Save changes to “${name}”?`, body: 'Your changes will be lost if you don’t save them.', confirm: 'Save', alternative: 'Discard' });
    return answer === 'confirm' ? save() : answer === 'alternative';
  });

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 2500);
    return () => clearTimeout(timer);
  }, [message]);

  const track = () => {
    const el = area.current!;
    const before = el.value.slice(0, el.selectionStart);
    setCursor({ line: before.split('\n').length, column: before.length - before.lastIndexOf('\n') });
  };
  /** Change text the way typing would, which keeps the browser's undo history intact. */
  const apply = ({ from, to, insert, select }: Edit) => {
    const el = area.current!;
    el.focus();
    el.setSelectionRange(from, to);
    if (insert) document.execCommand('insertText', false, insert);
    else if (from !== to) document.execCommand('delete');
    if (select) el.setSelectionRange(...select);
  };
  const setPref = (change: Partial<Prefs>) => setPrefs((p) => {
    const next = { ...p, ...change };
    storage.set(PREFS, JSON.stringify(next));
    return next;
  });

  const onKeyDown = (e: KeyboardEvent) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === 's') {
      if (e.shiftKey) { if (!loading) setPicker('save'); }
      else void save();
    } else if (ctrl && e.key === 'o') setPicker('open');
    else if (ctrl && (e.key === 'f' || e.key === 'h')) setFinding(true);
    else if (e.target === area.current && !loading && !e.nativeEvent.isComposing) {
      const { selectionStart: from, selectionEnd: to } = area.current!;
      const edit = e.key === 'Tab' && !ctrl ? indentLines(text, from, to, e.shiftKey) : e.key === 'Enter' && !ctrl && !e.shiftKey ? newLine(text, from, to, language) : ctrl && e.key === '/' ? toggleComment(text, from, to, language) : null;
      if (!edit) return;
      apply(edit);
    } else return;
    e.preventDefault();
  };

  if (failure) {
    return <EmptyState icon={FolderOpen} title={`Could not open “${name}”`}><p>{failure}</p><Button onClick={() => { setFailure(''); win.setArgs({}); }}>Start a new file</Button></EmptyState>;
  }
  const rich = text.length <= RICH;
  const markdown = language === 'markdown';
  const field = (
    <textarea ref={area} autoFocus={win.focused} value={text} aria-label={`Contents of ${name}`} wrap={prefs.wrap ? 'soft' : 'off'} spellCheck={!prefs.mono} data-quiet-focus
      className={cx('resize-none bg-transparent outline-none', rich ? 'editor-field' : 'min-w-0 flex-1 py-3 pr-5 pl-5')} placeholder={loading ? '' : 'Start typing'} readOnly={loading}
      onChange={(e) => setText(e.target.value)} onSelect={track} />
  );
  return (
    <div className="flex h-full flex-col" onKeyDown={onKeyDown}>
      <HeaderBar>
        <Button icon={FolderOpen} onClick={() => setPicker('open')}>Open</Button>
        <div className="min-w-0 flex-1 text-center leading-tight">
          <h1 className="truncate font-semibold">{dirty && <span className="text-accent-text" aria-label="Unsaved changes">• </span>}{name}</h1>
          <p className="truncate text-2xs text-dim">{path ? displayPath(dirname(path)) : 'Not saved yet'}</p>
        </div>
        {markdown && <IconButton label="Preview" icon={Columns2} active={prefs.preview} onClick={() => setPref({ preview: !prefs.preview })} />}
        <Button icon={Save} tone={dirty ? 'accent' : 'default'} onClick={() => void save()}>Save</Button>
        <IconButton label="Editor menu" icon={Menu} {...menuButton(() => [
          { label: 'New window', run: () => void launch('editor') },
          { label: 'Save as…', hint: 'Ctrl+Shift+S', run: () => setPicker('save') },
          !!path && { label: 'Version history…', run: () => showHistory(path) },
          { label: 'Find and replace', hint: 'Ctrl+F', run: () => setFinding(true) },
          { label: 'Download to computer', run: () => downloadBytes(path ? name : 'Untitled.txt', new TextEncoder().encode(text), 'text/plain') },
          'separator',
          { label: 'Wrap long lines', checked: prefs.wrap, run: () => setPref({ wrap: !prefs.wrap }) },
          { label: 'Line numbers', checked: prefs.numbers, run: () => setPref({ numbers: !prefs.numbers }) },
          { label: 'Monospace font', checked: prefs.mono, run: () => setPref({ mono: !prefs.mono }) },
        ], 'Editor menu')} />
      </HeaderBar>
      {changedOnDisk && path && (
        <div role="alert" className="flex items-center gap-2 border-b border-line bg-raised px-3 py-2">
          <span className="mr-auto text-warn">This file was changed somewhere else.</span>
          <Button onClick={() => void load(path)}>Reload it</Button><Button tone="ghost" onClick={() => setChangedOnDisk(false)}>Keep mine</Button>
        </div>
      )}
      {finding && <FindBar text={text} field={area} scroller={scroller} apply={apply} onClose={() => { setFinding(false); area.current?.focus(); }} />}
      <div className="flex min-h-0 flex-1 max-sm:flex-col">
        <div ref={scroller} className={cx('flex min-h-0 min-w-0 flex-1 overflow-auto leading-[1.65]', prefs.mono ? 'font-mono text-sm' : 'font-body text-base')}
          onMouseDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); area.current?.focus(); } }}>
          {rich ? (
            // The text is drawn underneath, line by line, and the field on top of it shows only its caret.
            <div className={cx('editor-sheet', prefs.wrap ? 'w-full' : 'min-w-full')} data-wrap={prefs.wrap} data-numbers={prefs.numbers} style={{ '--digits': `${String(text.split('\n').length).length}ch` } as React.CSSProperties}>
              <Lines text={text} language={prefs.mono ? language : 'plain'} />{field}
            </div>
          ) : field}
        </div>
        {markdown && prefs.preview && <Preview text={text} />}
      </div>
      <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-line px-4 text-xs text-dim tabular-nums">
        <span role="status">{message}</span>
        <span className="ml-auto">Ln {cursor.line}, Col {cursor.column}</span>{prefs.mono && language !== 'plain' && <span className="capitalize">{language}</span>}<span>{text.length.toLocaleString()} characters</span>
      </footer>
      {picker && (
        <FilePicker mode={picker} startDir={path ? dirname(path) : `${HOME}/Documents`} suggestedName={picker === 'save' ? (path ? name : 'Untitled.txt') : ''}
          onCancel={() => finishPicker(false)}
          onPick={async (to) => {
            if (picker === 'save') { await write(to); finishPicker(true); return; }
            finishPicker(false);
            // Reuse an untouched blank window; otherwise leave this document alone.
            if (!path && !dirty) win.setArgs({ path: to });
            else launch('editor', { path: to });
          }} />
      )}
    </div>
  );
}

function Preview({ text }: { text: string }) {
  // Typing always comes first; the preview catches up when there is time.
  const later = useDeferredValue(text);
  const view = useMemo(() => <Part name="look">{({ Markdown }) => <Markdown text={later} />}</Part>, [later]);
  return <div aria-label="Preview" role="region" tabIndex={0} data-quiet-focus className="min-h-0 min-w-0 flex-1 overflow-auto border-line bg-raised/50 px-6 py-5 text-base max-sm:border-t sm:border-l">{view}</div>;
}

const COLORS: Record<Token[0], string> = {
  text: '', comment: 'text-faint italic', string: 'text-[#8fd8a8]', number: 'text-[#ffb87a]', keyword: 'text-[#8cb8ff]', name: 'text-[#7fd6e6]', mark: 'text-[#c0b3ff]',
};
function Lines({ text, language }: { text: string; language: Language }) {
  const lines = useMemo(() => tokenize(text, language), [text, language]);
  return <div aria-hidden className="editor-lines">{lines.map((line, i) => <Line key={i} line={line} />)}</div>;
}
/** `tokenize` hands back the same array for a line that has not changed, so only edited lines render. */
const Line = memo(({ line }: { line: Token[] }): ReactNode => (
  <div>{line.map(([kind, part], i) => (kind === 'text' ? part : <span key={i} className={COLORS[kind]}>{part}</span>))}{!line.length && '\n'}</div>
));

function FindBar({ text, field, scroller, apply, onClose }: { text: string; field: React.RefObject<HTMLTextAreaElement | null>; scroller: React.RefObject<HTMLDivElement | null>; apply: (edit: Edit) => void; onClose: () => void }) {
  const [query, setQuery] = useState(() => { const el = field.current; const chosen = el ? el.value.slice(el.selectionStart, el.selectionEnd) : ''; return chosen.includes('\n') ? '' : chosen; });
  const [swap, setSwap] = useState('');
  const [exact, setExact] = useState(false);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => findAll(text, query, exact), [text, query, exact]);
  const current = Math.min(at, hits.length - 1);

  const show = (index: number) => {
    const hit = hits[index];
    const el = field.current;
    if (hit === undefined || !el) return;
    setAt(index);
    el.setSelectionRange(hit, hit + query.length);
    const line = text.slice(0, hit).split('\n').length - 1;
    const box = scroller.current!;
    const row = box.querySelector('.editor-lines')?.children[line];
    if (row) row.scrollIntoView({ block: 'nearest' });
    else el.scrollTop = (line / text.split('\n').length) * el.scrollHeight - el.clientHeight / 2;
  };
  const step = (delta: number) => { if (hits.length) show((current + delta + hits.length) % hits.length); };
  const replace = () => {
    const hit = hits[current];
    if (hit === undefined) return;
    apply({ from: hit, to: hit + query.length, insert: swap });
    input.current?.focus();
  };
  const replaceAll = () => {
    if (!hits.length) return;
    let out = '', from = 0;
    for (const hit of hits) { out += text.slice(from, hit) + swap; from = hit + query.length; }
    apply({ from: 0, to: text.length, insert: out + text.slice(from), select: [0, 0] });
    input.current?.focus();
  };
  useEffect(() => { input.current?.select(); }, []);
  useEffect(() => { if (query) show(Math.max(0, hits.findIndex((h) => h >= (field.current?.selectionStart ?? 0)))); }, [query, exact]); // oxlint-disable-line react-hooks/exhaustive-deps

  return (
    <search className="flex flex-wrap items-center gap-2 border-b border-line bg-raised px-3 py-2" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
      <span className="relative flex min-w-40 flex-1 items-center"><Search size={14} className="absolute left-2.5 text-faint" />
        <input ref={input} autoFocus className="field w-full !pr-20 !pl-8" placeholder="Find" aria-label="Find" value={query} spellCheck={false} onChange={(e) => { setQuery(e.target.value); setAt(0); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); } }} />
        <span role="status" className="absolute right-2.5 text-xs text-dim tabular-nums">{query && (hits.length ? `${current + 1} of ${hits.length}` : 'No results')}</span></span>
      <IconButton label="Previous match" icon={ChevronUp} disabled={!hits.length} onClick={() => step(-1)} /><IconButton label="Next match" icon={ChevronDown} disabled={!hits.length} onClick={() => step(1)} />
      <button type="button" aria-pressed={exact} aria-label="Match case" title="Match case" onClick={() => setExact(!exact)} className={cx('h-[1.85rem] rounded-control px-2 text-xs', exact ? 'bg-accent-soft' : 'text-dim hover:bg-white/8')}>Aa</button>
      <input className="field min-w-32 flex-1" placeholder="Replace with" aria-label="Replace with" value={swap} spellCheck={false} onChange={(e) => setSwap(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); replace(); } }} />
      <Button disabled={!hits.length} onClick={replace}>Replace</Button><Button disabled={!hits.length} onClick={replaceAll}>All</Button>
      <IconButton label="Close find" icon={X} onClick={onClose} />
    </search>
  );
}
