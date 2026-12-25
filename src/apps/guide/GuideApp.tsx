import { Check, ChevronLeft, ChevronRight, ShieldCheck } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { loadPart } from '@/lib/parts';
import { errorText } from '@/fs/errors';
import { DESKTOP } from '@/fs/path';
import { downloadBytes } from '@/system/file-actions';
import { vfs } from '@/system/filesystem';
import { openPath } from '@/system/launch';
import { notify } from '@/system/notifications';
import { useQuickLook } from '@/system/quick-look';
import { updateSettings, useSettings } from '@/system/settings';
import { useUndo } from '@/system/undo';
import { HeaderBar, useWindow } from '@/system/window-api';
import { useShell } from '@/shell/state';
import { performAloud } from '@/shell/perform';
import { ACCENTS, type AccentId } from '@/theme/accents';
import { WALLPAPERS, paintWallpaper, type WallpaperId } from '@/theme/wallpapers';
import { Button, Segmented, Toggle } from '@/ui/controls';
import { cx } from '@/ui/cx';
import { useWm } from '@/wm/store';

const PAGES: { title: string; intro: string; view: () => ReactNode }[] = [
  { title: 'Make it yours', intro: 'Every choice applies at once. All of them are in Settings too.', view: Look },
  { title: 'Learn by doing', intro: 'Try these on the desktop. Each one is ticked off when it happens.', view: Tour },
  { title: 'Keep your files safe', intro: 'Your files live in this browser, on this device, and nowhere else.', view: Safety },
];

export default function GuideApp() {
  const win = useWindow();
  const [at, setAt] = useState(0);
  const { title, intro, view: View } = PAGES[at]!;
  const last = at === PAGES.length - 1;
  return (
    <div className="flex h-full flex-col">
      <HeaderBar><h1 className="flex-1 text-center font-semibold">Getting started</h1></HeaderBar>
      <div key={at} className="min-h-0 flex-1 animate-rise overflow-auto px-8 py-7 max-sm:px-5">
        <h2 className="text-xl font-semibold">{title}</h2>
        <p className="mt-1 mb-6 text-base text-dim">{intro}</p>
        <View />
      </div>
      <footer className="flex items-center border-t border-line px-4 py-3">
        <Button tone="ghost" icon={ChevronLeft} className={at ? '' : 'invisible'} onClick={() => setAt(at - 1)}>Back</Button>
        <span className="flex flex-1 justify-center gap-2" role="img" aria-label={`Page ${at + 1} of ${PAGES.length}`}>{PAGES.map((p, i) => <span key={p.title} className={cx('h-1.5 rounded-full transition-all', i === at ? 'w-5 bg-accent' : 'w-1.5 bg-white/25')} />)}</span>
        <Button tone="accent" onClick={() => (last ? void win.close() : setAt(at + 1))}>{last ? 'Finish' : <>Next<ChevronRight size={15} /></>}</Button>
      </footer>
    </div>
  );
}

function Look() {
  const s = useSettings();
  return (
    <div className="grid gap-6">
      <div role="radiogroup" aria-label="Wallpaper" className="grid grid-cols-3 gap-3">
        {(Object.keys(WALLPAPERS) as WallpaperId[]).map((id) => (
          <button key={id} type="button" role="radio" aria-checked={s.wallpaper === id} onClick={() => updateSettings({ wallpaper: id })} className="grid gap-1 text-left text-xs">
            <Paper id={id} accent={ACCENTS[s.accent].base} selected={s.wallpaper === id} /><span className={s.wallpaper === id ? '' : 'text-dim'}>{WALLPAPERS[id].name}</span>
          </button>
        ))}
      </div>
      <div className="divide-y divide-line border-y border-line [&>*]:flex [&>*]:min-h-13 [&>*]:items-center [&>*]:justify-between [&>*]:gap-4">
        <div><span>Accent color</span>
          <span role="radiogroup" aria-label="Accent color" className="flex gap-3">
            {(Object.keys(ACCENTS) as AccentId[]).map((id) => <button key={id} type="button" role="radio" aria-checked={s.accent === id} aria-label={ACCENTS[id].name} title={ACCENTS[id].name} onClick={() => updateSettings({ accent: id })} className={cx('size-6 rounded-full', s.accent === id && 'outline-2 outline-offset-2 outline-white/70')} style={{ background: ACCENTS[id].base }} />)}
          </span></div>
        <div><span>Dock</span><Segmented label="Dock position" value={s.dockPosition} onChange={(dockPosition) => updateSettings({ dockPosition })} options={[{ value: 'left', label: 'Left' }, { value: 'bottom', label: 'Bottom' }]} /></div>
        <div><span>24-hour clock</span><Toggle label="24-hour clock" checked={s.clock24h} onChange={(clock24h) => updateSettings({ clock24h })} /></div>
      </div>
    </div>
  );
}
function Paper({ id, accent, selected }: { id: WallpaperId; accent: string; selected: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => { if (canvas.current) paintWallpaper(canvas.current, id, accent); }, [id, accent]);
  return <canvas ref={canvas} width={320} height={200} className={cx('block aspect-[8/5] w-full rounded-md ring-2', selected ? 'ring-accent' : 'ring-white/10')} />;
}

/** What has been done since the guide opened. Module state, so going back a page keeps the ticks. */
const seen = new Set<string>();
function Tour() {
  const [, tick] = useState(0);
  const touch = matchMedia('(pointer: coarse)').matches;
  useEffect(() => {
    const mark = (id: string) => { if (!seen.has(id)) { seen.add(id); tick((n) => n + 1); } };
    const stops = [
      useShell.subscribe((s) => { if (s.overview !== 'closed') mark('activities'); if (s.query) mark('search'); }),
      useWm.subscribe((s) => { if (Object.values(s.windows).some((w) => w.snap && w.snap !== 'maximized')) mark('tile'); }),
      useQuickLook.subscribe((s) => { if (s.look) mark('look'); }),
      useUndo.subscribe((s) => { if (s.future.length) mark('undo'); }),
    ];
    return () => stops.forEach((stop) => stop());
  }, []);
  const steps: [string, string, ReactNode][] = [
    ['activities', 'Open Activities', touch ? 'Tap the logo in the top corner. It shows your windows, workspaces and apps.' : <>Press <Key>Ctrl</Key> <Key>Space</Key>, or the logo in the top corner. It shows your windows, workspaces and apps.</>],
    ['search', 'Search for something', <>In Activities, just type. Try <q>tile</q>, <q>night</q>, <q>12 * 7</q> or a word from one of your files.</>],
    ['tile', 'Tile this window', touch ? 'Search for “tile” and choose a side.' : 'Drag it by its title to the left or right edge, or rest the pointer on its maximize button.'],
    ['look', 'Look inside a file', <>Select a file on the desktop and press <Key>Space</Key>. <Link onClick={() => void openPath(DESKTOP)}>Show the Desktop folder</Link></>],
    ['undo', 'Change your mind', <><Link onClick={() => void performAloud('file.folder', {}, 'desktop')}>Make a folder on the desktop</Link>, then take it back with Undo or <Key>Ctrl</Key> <Key>Z</Key>.</>],
  ];
  return (
    <ul className="grid gap-1">
      {steps.map(([id, title, text]) => {
        const done = seen.has(id);
        return (
          <li key={id} className="flex gap-3.5 rounded-lg py-2">
            <span role="img" aria-label={done ? 'Done' : 'To do'} className={cx('mt-0.5 grid size-6 shrink-0 place-items-center rounded-full transition-colors', done ? 'bg-ok text-void' : 'ring-1 ring-line-strong')}>{done && <Check size={15} strokeWidth={3} />}</span>
            <span><span className="block text-base font-medium">{title}</span><span className="text-dim">{text}</span></span>
          </li>
        );
      })}
    </ul>
  );
}
const Key = ({ children }: { children: string }) => <kbd className="rounded border border-line-strong bg-raised px-1.5 py-px text-xs text-ink">{children}</kbd>;
const Link = ({ children, onClick }: { children: string; onClick: () => void }) => <button type="button" className="text-accent-text underline underline-offset-2" onClick={onClick}>{children}</button>;

function Safety() {
  const history = useSettings((s) => s.fileHistory);
  const [safe, setSafe] = useState<boolean | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => { void navigator.storage?.persisted?.().then(setSafe, () => undefined); }, []);
  const protect = async () => {
    const granted = await navigator.storage?.persist?.().catch(() => false) ?? false;
    setSafe(granted);
    setNote(granted ? '' : 'Your browser declined for now. It usually agrees once you use NexoOS often, bookmark it or install it.');
  };
  const backup = async () => {
    try { downloadBytes(`nexo-os-backup-${new Date().toLocaleDateString('en-CA')}.json`, await (await loadPart('backup')).exportHome(vfs()), 'application/json'); } catch (e) { notify({ title: 'Backup failed', body: errorText(e), tone: 'error', appId: 'guide' }); }
  };
  const item = (title: string, text: ReactNode, action: ReactNode) => <div className="flex items-center gap-5 py-4 max-sm:flex-col max-sm:items-start"><div className="flex-1"><p className="text-base font-medium">{title}</p><p className="text-dim">{text}</p></div>{action}</div>;
  return (
    <div className="divide-y divide-line border-y border-line">
      {item('Ask the browser to keep them', note || 'Browsers may clear a site’s data when the disk is nearly full. This asks yours not to.', safe ? <span className="flex items-center gap-1.5 text-ok"><ShieldCheck size={17} />Protected</span> : <Button disabled={!navigator.storage?.persist} onClick={() => void protect()}>Protect files</Button>)}
      {item('Save a copy now and then', 'A backup is one file with everything in your home folder. Settings can bring it back, here or on another device.', <Button onClick={() => void backup()}>Export backup</Button>)}
      {item('Keep earlier versions', 'When you save over a file, what it held before stays in its version history. Right-click the file to see it.', <Toggle label="Keep earlier versions" checked={history} onChange={(fileHistory) => updateSettings({ fileHistory })} />)}
    </div>
  );
}
