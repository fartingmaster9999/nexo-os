import { ChevronLeft, ChevronRight, FileText, History, RotateCcw, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { appsFor } from '@/apps/registry';
import { errorText } from '@/fs/errors';
import { describeType, isImageMime, isTextMime } from '@/fs/mime';
import { basename, displayPath, dirname, isInside, TRASH } from '@/fs/path';
import type { FsEntry } from '@/fs/types';
import type { FileVersion } from '@/fs/vfs';
import { formatBytes, formatModified, plural } from '@/lib/format';
import { Markdown } from '@/lib/markdown';
import { vfs } from '@/system/filesystem';
import { openPath } from '@/system/launch';
import { flash } from '@/system/notifications';
import { useQuickLook } from '@/system/quick-look';
import { useSettings } from '@/system/settings';
import { Button, EmptyState, IconButton, Spinner } from '@/ui/controls';
import { cx } from '@/ui/cx';
import { Modal } from '@/ui/dialog';
import { FileIcon } from '@/ui/FileIcon';

const MAX_TEXT = 200_000;

export function QuickLookWindows() {
  const { look, history } = useQuickLook();
  return <>{look && <QuickLook {...look} />}{history && <HistoryDialog key={history} path={history} />}</>;
}

// ── Quick Look ───────────────────────────────────────────────────────────────

function QuickLook({ entries, at }: { entries: FsEntry[]; at: number }) {
  const entry = entries[at]!;
  const close = () => useQuickLook.setState({ look: null });
  const step = (delta: number) => useQuickLook.setState({ look: { entries, at: Math.min(entries.length - 1, Math.max(0, at + delta)) } });
  const trashed = isInside(entry.path, TRASH);
  const app = entry.kind === 'directory' ? 'Files' : appsFor(entry.mime)[0]?.name;
  const open = () => { close(); void openPath(entry.path); };
  return (
    <Modal label={`Quick Look: ${entry.name}`} fixed onEscape={close}>
      <div className="flex h-[min(38rem,80dvh)] w-[min(52rem,calc(100vw-2rem))] flex-col" onKeyDown={(e) => {
        const act = { ' ': close, ArrowLeft: () => step(-1), ArrowUp: () => step(-1), ArrowRight: () => step(1), ArrowDown: () => step(1) }[e.key];
        if (!act || (e.key === ' ' && (e.target as Element).closest('button'))) return;
        e.preventDefault();
        act();
      }}>
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
          <IconButton label="Close" icon={X} onClick={close} />
          <div className="min-w-0 flex-1 text-center leading-tight">
            <h2 className="truncate font-semibold">{entry.name}</h2>
            <p className="truncate text-2xs text-dim">{describeType(entry)}{entry.kind === 'file' && `, ${formatBytes(entry.size)}`}{entries.length > 1 && `, ${at + 1} of ${entries.length}`}</p>
          </div>
          {entries.length > 1 && <><IconButton label="Previous" icon={ChevronLeft} disabled={at === 0} onClick={() => step(-1)} /><IconButton label="Next" icon={ChevronRight} disabled={at === entries.length - 1} onClick={() => step(1)} /></>}
          {app && !trashed && <Button tone="accent" onClick={open}>Open in {app}</Button>}
        </header>
        {/* Takes the keyboard, so Space closes again and the arrows move through the folder. */}
        <div ref={(el) => el?.focus()} key={entry.id} tabIndex={0} data-quiet-focus aria-label={`Contents of ${entry.name}`} role="document" className="relative min-h-0 flex-1 overflow-auto outline-none">
          <Preview entry={entry} />
        </div>
      </div>
    </Modal>
  );
}

/** What a file looks like, for anything that needs to show one. */
export function Preview({ entry }: { entry: FsEntry }) {
  const [content, setContent] = useState<ReactNode>(null);
  useEffect(() => {
    let stale = false;
    let url = '';
    const facts = (note: string) => (
      <div className="grid h-full place-content-center justify-items-center gap-4 p-8 text-center"><FileIcon entry={entry} size={112} /><p className="text-dim">{note}</p></div>
    );
    const load = async (): Promise<ReactNode> => {
      if (entry.kind === 'directory') {
        const { files, directories, bytes } = await vfs().measure(entry.path);
        return facts(`${plural(files, 'file')} in ${plural(directories - 1, 'folder')}, ${formatBytes(bytes)}`);
      }
      if (isImageMime(entry.mime)) {
        url = URL.createObjectURL(new Blob([await vfs().readBytes(entry.path) as BlobPart], { type: entry.mime }));
        return <img src={url} alt={entry.name} draggable={false} className="absolute inset-0 size-full object-contain p-4" />;
      }
      if (!isTextMime(entry.mime)) return facts('There is no preview for this kind of file.');
      const bytes = await vfs().readBytes(entry.path);
      const text = new TextDecoder().decode(bytes.subarray(0, MAX_TEXT));
      return (
        <div className="px-7 py-6">
          {!text ? <p className="text-dim">This file is empty.</p> : entry.mime === 'text/markdown' ? <Markdown text={text} /> : <pre className="selectable font-mono text-[0.8125rem] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</pre>}
          {bytes.length > MAX_TEXT && <p className="mt-6 text-dim">Only the beginning is shown.</p>}
        </div>
      );
    };
    // Something that opens at once should not flash a spinner first.
    const slow = setTimeout(() => setContent(<div className="grid h-full place-items-center"><Spinner /></div>), 150);
    load().catch((error: unknown) => facts(errorText(error))).then((view) => {
      clearTimeout(slow);
      if (stale) URL.revokeObjectURL(url);
      else setContent(view);
    }, () => undefined);
    return () => { stale = true; clearTimeout(slow); URL.revokeObjectURL(url); };
  }, [entry]);
  return content;
}

// ── Version history ──────────────────────────────────────────────────────────

function HistoryDialog({ path }: { path: string }) {
  const h24 = useSettings((s) => s.clock24h);
  const on = useSettings((s) => s.fileHistory);
  const [versions, setVersions] = useState<FileVersion[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState('');
  const close = () => useQuickLook.setState({ history: null });

  useEffect(() => { vfs().versions(path).then((list) => { setVersions(list); setSelected(list[0]?.id ?? null); }, (e: unknown) => { setVersions([]); setError(errorText(e)); }); }, [path]);
  useEffect(() => {
    if (!selected) return;
    let stale = false;
    setText(null);
    Promise.all([vfs().stat(path), vfs().readVersion(path, selected)]).then(([entry, bytes]) => {
      if (!stale) setText(isTextMime(entry.mime) ? new TextDecoder().decode(bytes.subarray(0, MAX_TEXT)) : `${formatBytes(bytes.length)}. This kind of file has no preview.`);
    }, (e: unknown) => { if (!stale) setError(errorText(e)); });
    return () => { stale = true; };
  }, [path, selected]);

  const restore = async () => {
    const id = selected!;
    try {
      await vfs().restoreVersion(path, id);
      close();
      flash(`Restored an earlier “${basename(path)}”. What it held before is in its history`);
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <Modal label={`Version history of ${basename(path)}`} fixed onEscape={close}>
      <div className="flex h-[min(34rem,80dvh)] w-[min(48rem,calc(100vw-2rem))] flex-col">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
          <History size={17} className="text-accent-text" />
          <div className="min-w-0 flex-1 leading-tight"><h2 className="truncate font-semibold">Version history</h2><p className="truncate text-2xs text-dim">{basename(path)} in {displayPath(dirname(path))}</p></div>
          <IconButton label="Close" icon={X} onClick={close} />
        </header>
        {error && <p role="alert" className="border-b border-line px-4 py-2 text-danger">{error}</p>}
        {!versions ? <div className="grid flex-1 place-items-center"><Spinner /></div> : !versions.length ? (
          <EmptyState icon={FileText} title="No earlier versions yet"><p>{on ? 'NexoOS keeps one each time this file is changed, at most once a minute.' : 'File history is turned off in Settings > Storage.'}</p></EmptyState>
        ) : (
          <div className="flex min-h-0 flex-1 max-sm:flex-col">
            <ul aria-label="Versions" className="w-52 shrink-0 overflow-auto border-r border-line bg-raised/60 p-2 max-sm:h-32 max-sm:w-full">
              {versions.map((v) => (
                <li key={v.id}><button type="button" aria-current={v.id === selected} onClick={() => setSelected(v.id)} className={cx('flex w-full items-baseline gap-2 rounded-control px-2.5 py-1.5 text-left', v.id === selected ? 'bg-accent-soft' : 'hover:bg-white/6')}>
                  <span className="flex-1 truncate">{formatVersion(v.modifiedAt, h24)}</span><span className="text-2xs text-dim tabular-nums">{formatBytes(v.size)}</span>
                </button></li>
              ))}
            </ul>
            <div className="flex min-w-0 flex-1 flex-col">
              <pre tabIndex={0} aria-label="What the file held" data-quiet-focus className="selectable min-h-0 flex-1 overflow-auto px-5 py-4 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</pre>
              <footer className="flex items-center justify-end gap-2 border-t border-line p-3"><Button onClick={close}>Cancel</Button><Button tone="accent" icon={RotateCcw} disabled={text === null} onClick={() => void restore()}>Restore this version</Button></footer>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
/** Several versions of one day only differ in their time. */
const formatVersion = (ms: number, h24: boolean): string => {
  const day = formatModified(ms, h24);
  const today = new Date(ms).toDateString() === new Date().toDateString();
  return today ? `Today, ${day}` : `${day}, ${formatModified(ms, h24, new Date(ms))}`;
};
