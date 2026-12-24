import { ArrowUp } from 'lucide-react';
import { useState } from 'react';
import { HOME, basename, dirname, displayPath, join } from '@/fs/path';
import { isTextMime } from '@/fs/mime';
import { errorText } from '@/fs/errors';
import { useDirectory } from '@/system/filesystem';
import { Button, IconButton } from './controls';
import { cx } from './cx';
import { Modal } from './dialog';
import { FileIcon } from './FileIcon';

interface Props {
  mode: 'open' | 'save';
  /** Folder to start in, or a full path whose folder and name are used. */
  startDir?: string;
  suggestedName?: string;
  onPick: (path: string) => void | Promise<void>;
  onCancel: () => void;
}

/** The system file dialog, for any app that opens or saves files. */
export function FilePicker({ mode, startDir = `${HOME}/Documents`, suggestedName = '', onPick, onCancel }: Props) {
  const [dir, setDir] = useState(startDir);
  const [name, setName] = useState(suggestedName);
  const [error, setError] = useState('');
  const [replacing, setReplacing] = useState(false);
  const { entries, error: failed } = useDirectory(dir);
  const shown = entries.filter((e) => !e.name.startsWith('.'));

  const choose = async (file: string) => {
    if (!file) return;
    if (file.includes('/')) return setError('Names cannot contain “/”.');
    const clash = entries.find((e) => e.name === file);
    if (clash?.kind === 'directory') return setDir(clash.path);
    if (mode === 'save' && clash && !replacing) return setReplacing(true);
    try {
      await onPick(join(dir, file));
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Modal label={mode === 'open' ? 'Open file' : 'Save file'} onEscape={onCancel}>
      <form className="grid w-[30rem] max-w-full gap-3 p-4" onSubmit={(e) => { e.preventDefault(); void choose(name.trim()); }}>
        <div className="flex items-center gap-2">
          <h2 className="mr-auto text-lg font-semibold">{mode === 'open' ? 'Open file' : 'Save as'}</h2>
          <span className="truncate font-mono text-xs text-dim">{displayPath(dir)}</span>
          <IconButton label="Parent folder" icon={ArrowUp} disabled={dir === '/'} onClick={() => setDir(dirname(dir))} />
        </div>
        <div role="listbox" aria-label={`Contents of ${basename(dir) || 'disk'}`} className="h-56 overflow-auto rounded-control border border-line bg-black/20 p-1">
          {failed && <p className="p-3 text-danger">{failed.reason}</p>}
          {!failed && !shown.length && <p className="p-3 text-dim">This folder is empty</p>}
          {shown.map((e) => {
            const usable = e.kind === 'directory' || mode === 'save' || isTextMime(e.mime);
            return (
              <button key={e.id} type="button" role="option" aria-selected={name === e.name} disabled={!usable}
                onClick={() => { setReplacing(false); setError(''); if (e.kind === 'directory') setDir(e.path); else setName(e.name); }}
                onDoubleClick={() => { if (e.kind === 'file') void choose(e.name); }}
                className={cx('flex h-8 w-full items-center gap-2.5 rounded-[5px] px-2 text-left disabled:opacity-35', name === e.name ? 'bg-accent-soft' : 'hover:bg-white/6')}>
                <FileIcon entry={e} size={20} /><span className="truncate">{e.name}</span>
              </button>
            );
          })}
        </div>
        <input className="field" aria-label="File name" placeholder="File name" value={name} autoFocus={mode === 'save'} spellCheck={false}
          onChange={(e) => { setName(e.target.value); setReplacing(false); setError(''); }} />
        {error && <p role="alert" className="text-danger">{error}</p>}
        {replacing && <p role="alert" className="text-warn">“{name}” already exists here. Saving will replace it.</p>}
        <div className="flex justify-end gap-2">
          <Button onClick={onCancel}>Cancel</Button>
          <Button type="submit" tone={replacing ? 'danger' : 'accent'} disabled={!name.trim()}>{mode === 'open' ? 'Open' : replacing ? 'Replace' : 'Save'}</Button>
        </div>
      </form>
    </Modal>
  );
}
