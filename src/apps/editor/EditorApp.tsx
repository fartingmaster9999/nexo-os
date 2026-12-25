import { FolderOpen, Menu, Save } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { AppProps } from '@/apps/types';
import { errorText } from '@/fs/errors';
import { HOME, basename, dirname, displayPath } from '@/fs/path';
import { downloadBytes } from '@/system/file-actions';
import { vfs } from '@/system/filesystem';
import { launch } from '@/system/launch';
import { storage } from '@/system/settings';
import { HeaderBar, useCloseGuard, useWindow } from '@/system/window-api';
import { FilePicker } from '@/ui/FilePicker';
import { Button, EmptyState, IconButton } from '@/ui/controls';
import { menuButton } from '@/ui/menu';

const PREFS = 'nexo.editor';
interface Prefs { wrap: boolean; mono: boolean; numbers: boolean }
const readPrefs = (): Prefs => {
  try { return { wrap: true, mono: true, numbers: true, ...(JSON.parse(storage.get(PREFS) ?? '{}') as Partial<Prefs>) }; } catch { return { wrap: true, mono: true, numbers: true }; }
};
const LARGE = 2_000_000;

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
  const gutter = useRef<HTMLDivElement>(null);
  const loadedPath = useRef<string | null>(null);
  /** Set while the close dialog waits for "Save as" to finish. */
  const afterSave = useRef<((ok: boolean) => void) | null>(null);
  const dirty = text !== saved;
  const name = path ? basename(path) : 'Untitled';

  const load = async (from: string) => {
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
  const setPref = (change: Partial<Prefs>) => setPrefs((p) => {
    const next = { ...p, ...change };
    storage.set(PREFS, JSON.stringify(next));
    return next;
  });

  const onKeyDown = (e: KeyboardEvent) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === 's') {
      if (e.shiftKey) setPicker('save');
      else void save();
    } else if (ctrl && e.key === 'o') setPicker('open');
    else if (e.key === 'Tab' && e.target === area.current && !e.shiftKey && !ctrl) {
      // execCommand keeps the browser's undo history intact, which setting the value would destroy.
      document.execCommand('insertText', false, '  ');
    } else return;
    e.preventDefault();
  };

  if (failure) {
    return <EmptyState icon={FolderOpen} title={`Could not open “${name}”`}><p>{failure}</p><Button onClick={() => { setFailure(''); win.setArgs({}); }}>Start a new file</Button></EmptyState>;
  }
  const count = text.split('\n').length;
  // Numbers only line up when every line is one row tall, so they need wrapping off.
  const numbers = prefs.numbers && !prefs.wrap;
  return (
    <div className="flex h-full flex-col" onKeyDown={onKeyDown}>
      <HeaderBar>
        <Button icon={FolderOpen} onClick={() => setPicker('open')}>Open</Button>
        <div className="min-w-0 flex-1 text-center leading-tight">
          <h1 className="truncate font-semibold">{dirty && <span className="text-accent-text" aria-label="Unsaved changes">• </span>}{name}</h1>
          <p className="truncate text-2xs text-dim">{path ? displayPath(dirname(path)) : 'Not saved yet'}</p>
        </div>
        <Button icon={Save} tone={dirty ? 'accent' : 'default'} onClick={() => void save()}>Save</Button>
        <IconButton label="Editor menu" icon={Menu} {...menuButton(() => [
          { label: 'New window', run: () => void launch('editor') },
          { label: 'Save as…', hint: 'Ctrl+Shift+S', run: () => setPicker('save') },
          { label: 'Download to computer', run: () => downloadBytes(path ? name : 'Untitled.txt', new TextEncoder().encode(text), 'text/plain') },
          'separator',
          { label: 'Wrap long lines', checked: prefs.wrap, run: () => setPref({ wrap: !prefs.wrap }) },
          { label: 'Line numbers', checked: numbers, hint: prefs.wrap ? 'Turns off wrap' : '', run: () => setPref(numbers ? { numbers: false } : { numbers: true, wrap: false }) },
          { label: 'Monospace font', checked: prefs.mono, run: () => setPref({ mono: !prefs.mono }) },
        ], 'Editor menu')} />
      </HeaderBar>
      {changedOnDisk && path && (
        <div role="alert" className="flex items-center gap-2 border-b border-line bg-raised px-3 py-2">
          <span className="mr-auto text-warn">This file was changed somewhere else.</span>
          <Button onClick={() => void load(path)}>Reload it</Button><Button tone="ghost" onClick={() => setChangedOnDisk(false)}>Keep mine</Button>
        </div>
      )}
      <div className={`flex min-h-0 flex-1 ${prefs.mono ? 'font-mono text-sm' : 'font-body text-base'} leading-[1.65]`}>
        {numbers && <div ref={gutter} aria-hidden className="shrink-0 overflow-hidden py-3 pr-3 pl-4 text-right text-faint tabular-nums select-none"><pre className="pb-8 [font:inherit]">{Array.from({ length: count }, (_, i) => i + 1).join('\n')}</pre></div>}
        <textarea ref={area} autoFocus={win.focused} value={text} aria-label={`Contents of ${name}`} wrap={prefs.wrap ? 'soft' : 'off'} spellCheck={!prefs.mono} data-quiet-focus
          className={`min-w-0 flex-1 resize-none bg-transparent py-3 pr-5 outline-none ${numbers ? 'pl-1' : 'pl-5'}`} placeholder="Start typing"
          onChange={(e) => setText(e.target.value)} onSelect={track} onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }} />
      </div>
      <footer className="flex h-7 shrink-0 items-center gap-4 border-t border-line px-4 text-xs text-dim tabular-nums">
        <span role="status">{message}</span>
        <span className="ml-auto">Ln {cursor.line}, Col {cursor.column}</span><span>{text.length.toLocaleString()} characters</span>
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
