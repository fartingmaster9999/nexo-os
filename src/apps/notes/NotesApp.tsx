import { ChevronLeft, CircleAlert, History, NotebookPen, Plus, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppProps } from '@/apps/types';
import { errorText } from '@/fs/errors';
import { HOME, extname, join } from '@/fs/path';
import type { FsEntry } from '@/fs/types';
import { formatModified } from '@/lib/format';
import { vfs, useDirectory } from '@/system/filesystem';
import { moveToTrash } from '@/system/file-actions';
import { notify } from '@/system/notifications';
import { showHistory } from '@/system/quick-look';
import { useSettings } from '@/system/settings';
import { HeaderBar, useCloseGuard, useWindow } from '@/system/window-api';
import { Button, EmptyState, IconButton } from '@/ui/controls';
import { cx } from '@/ui/cx';

const FOLDER = `${HOME}/Documents/Notes`;
const SAVE_DELAY = 500;

/** Notes are ordinary Markdown files, so Files, Text Editor and Terminal all see the same ones. */
export default function NotesApp({ args }: AppProps) {
  const win = useWindow();
  const { entries, loading, error } = useDirectory(FOLDER);
  const h24 = useSettings((s) => s.clock24h);
  const [openId, setOpenId] = useState<string | null>(typeof args.note === 'string' ? args.note : null);
  const [previews, setPreviews] = useState<Record<string, { rev: number; title: string; body: string }>>({});
  const [query, setQuery] = useState('');
  const notes = entries.filter((e) => e.kind === 'file' && extname(e.name) === '.md').sort((a, b) => b.modifiedAt - a.modifiedAt);

  useEffect(() => {
    let stale = false;
    void Promise.all(notes.filter((n) => previews[n.id]?.rev !== n.rev).map(async (n) => {
      const text = await vfs().readText(n.path).catch(() => '');
      const lines = text.split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).filter(Boolean);
      return [n.id, { rev: n.rev, title: lines[0] ?? 'Empty note', body: lines.slice(1).join(' ') }] as const;
    })).then((fresh) => { if (!stale && fresh.length) setPreviews((p) => ({ ...p, ...Object.fromEntries(fresh) })); });
    return () => { stale = true; };
  }, [entries]); // oxlint-disable-line react-hooks/exhaustive-deps

  const q = query.trim().toLowerCase();
  const shown = notes.filter((n) => !q || `${previews[n.id]?.title} ${previews[n.id]?.body}`.toLowerCase().includes(q));
  const current = notes.find((n) => n.id === openId) ?? (win.compact ? undefined : shown[0]);

  const open = (id: string | null) => {
    setOpenId(id);
    win.setArgs({ note: id ?? undefined });
  };
  // Keep the open note open even as edits reorder the list around it.
  useEffect(() => { if (current && openId !== current.id) open(current.id); }, [current?.id]); // oxlint-disable-line react-hooks/exhaustive-deps

  const create = async () => {
    try {
      await vfs().mkdir(FOLDER, { recursive: true });
      const day = new Date().toLocaleDateString('en-CA');
      const path = join(FOLDER, await vfs().freeName(FOLDER, `Note ${day}.md`));
      await vfs().writeText(path, '', { exclusive: true });
      setQuery('');
      open((await vfs().stat(path)).id);
    } catch (e) {
      notify({ title: 'Could not create a note', body: errorText(e), tone: 'error', appId: 'notes' });
    }
  };

  const list = (!win.compact || !current) && (
    <aside className={cx('flex shrink-0 flex-col border-r border-line bg-raised/60', win.compact ? 'w-full' : 'w-60')} aria-label="All notes">
      <label className="relative m-2.5 flex items-center"><Search size={14} className="absolute left-2.5 text-faint" /><input className="field w-full !pl-8" placeholder="Search notes" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      <ul className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-0.5 overflow-auto px-2 pb-2">
        {shown.map((n) => (
          <li key={n.id}>
            <button type="button" aria-current={n.id === current?.id} onClick={() => open(n.id)} className={cx('w-full rounded-control px-2.5 py-2 text-left', n.id === current?.id ? 'bg-accent-soft' : 'hover:bg-white/5')}>
              <span className="block truncate font-medium">{previews[n.id]?.title ?? n.name}</span>
              <span className="flex gap-2 text-xs text-dim"><time className="shrink-0">{formatModified(n.modifiedAt, h24)}</time><span className="truncate">{previews[n.id]?.body}</span></span>
            </button>
          </li>
        ))}
        {!shown.length && notes.length > 0 && <li className="p-3 text-center text-dim">No notes match</li>}
      </ul>
    </aside>
  );

  return (
    <div className="flex h-full">
      <HeaderBar>
        {win.compact && current ? <IconButton label="All notes" icon={ChevronLeft} onClick={() => open(null)} /> : <Button icon={Plus} onClick={() => void create()}>New note</Button>}
        <h1 className="min-w-0 flex-1 truncate text-center font-semibold">{(current && previews[current.id]?.title) || 'Notes'}</h1>
        {current && <IconButton label="Version history" icon={History} onClick={() => showHistory(current.path)} />}
        {current && <IconButton label="Move note to trash" icon={Trash2} onClick={() => void moveToTrash([current.path]).then(() => open(null))} />}
      </HeaderBar>
      {list}
      {current ? <NoteEditor key={current.id} entry={current} /> : !win.compact && !loading && (
        <div className="flex-1"><EmptyState icon={NotebookPen} title={error ? 'Notes folder is missing' : 'No notes yet'}><Button tone="accent" icon={Plus} onClick={() => void create()}>Write one</Button></EmptyState></div>
      )}
    </div>
  );
}

function NoteEditor({ entry }: { entry: FsEntry }) {
  const { focused } = useWindow();
  const [text, setText] = useState<string | null>(null);
  const [status, setStatus] = useState<'saved' | 'pending' | string>('saved');
  const [failed, setFailed] = useState('');
  const disk = useRef('');
  const latest = useRef<{ text: string | null; path: string }>({ text: null, path: entry.path });
  latest.current = { text, path: entry.path };

  const flush = useCallback(async (): Promise<boolean> => {
    const { text: now, path } = latest.current;
    if (now === null || now === disk.current) return true;
    const before = disk.current;
    disk.current = now;
    try {
      await vfs().writeText(path, now);
      setStatus('saved');
      return true;
    } catch (e) {
      disk.current = before;
      setStatus(`Not saved: ${errorText(e)}`);
      return false;
    }
  }, []);

  // `rev` changes when any app writes this file. Unsaved typing here wins over it.
  useEffect(() => {
    let stale = false;
    void vfs().readText(entry.path).then((content) => {
      if (stale || (latest.current.text !== null && latest.current.text !== disk.current)) return;
      disk.current = content;
      setText(content);
      setFailed('');
    }, (e: unknown) => { if (!stale) setFailed(errorText(e)); });
    return () => { stale = true; };
  }, [entry.path, entry.rev]);

  useEffect(() => {
    if (text === null || text === disk.current) return;
    setStatus('pending');
    const timer = setTimeout(() => void flush(), SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [text, flush]);
  // Switching notes or closing the window must not drop the last half second of typing.
  useEffect(() => {
    // Phones close a page in the background without asking it.
    const leave = () => { if (document.hidden) void flush(); };
    document.addEventListener('visibilitychange', leave);
    return () => { document.removeEventListener('visibilitychange', leave); void flush(); };
  }, [flush]);
  useCloseGuard(status !== 'saved', flush);

  if (text === null) return <div className="flex-1">{failed && <EmptyState icon={CircleAlert} title="This note could not be read"><p>{failed}</p></EmptyState>}</div>;
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <textarea autoFocus={focused} value={text} onChange={(e) => setText(e.target.value)} aria-label="Note text" placeholder="The first line becomes the title" data-quiet-focus
        className="min-h-0 flex-1 resize-none bg-transparent px-7 py-6 font-body text-[0.95rem] leading-[1.7] outline-none" />
      <footer role="status" className={cx('px-7 pb-2 text-xs', status === 'saved' || status === 'pending' ? 'text-faint' : 'text-danger')}>{status === 'saved' ? 'Saved' : status === 'pending' ? 'Saving…' : status}</footer>
    </div>
  );
}
