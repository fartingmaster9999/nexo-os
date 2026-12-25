import { Accessibility, ArrowLeft, Check, HardDrive, Image, Info, Keyboard, Monitor, PanelLeft } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import type { AppProps } from '@/apps/types';
import { errorText } from '@/fs/errors';
import { basename } from '@/fs/path';
import { assetOrigin, savingData } from '@/lib/delivery';
import { MAX_VERSIONS } from '@/fs/vfs';
import { formatBytes } from '@/lib/format';
import { performAloud } from '@/shell/perform';
import { SHORTCUTS } from '@/shell/shortcuts';
import { loadPart } from '@/lib/parts';
import { downloadBytes } from '@/system/file-actions';
import { vfs } from '@/system/filesystem';
import { notify } from '@/system/notifications';
import { eraseEverything } from '@/system/erase';
import { DEFAULT_SETTINGS, updateSettings, useSettings } from '@/system/settings';
import { HeaderBar, useWindow } from '@/system/window-api';
import { ACCENTS, type AccentId } from '@/theme/accents';
import { WALLPAPERS, paintWallpaper, type WallpaperId } from '@/theme/wallpapers';
import { NexoMark } from '@/ui/app-icons';
import { Button, IconButton, Segmented, Slider, Toggle } from '@/ui/controls';
import { cx } from '@/ui/cx';

const PANES = {
  appearance: { name: 'Appearance', icon: Image, view: Appearance },
  desktop: { name: 'Desktop', icon: Monitor, view: DesktopPane },
  dock: { name: 'Dock', icon: PanelLeft, view: DockPane },
  accessibility: { name: 'Accessibility', icon: Accessibility, view: AccessibilityPane },
  keyboard: { name: 'Keyboard', icon: Keyboard, view: KeyboardPane },
  storage: { name: 'Storage', icon: HardDrive, view: StoragePane },
  about: { name: 'About', icon: Info, view: About },
} satisfies Record<string, { name: string; icon: ComponentType<{ size?: number; strokeWidth?: number; className?: string }>; view: ComponentType }>;
type PaneId = keyof typeof PANES;

export default function SettingsApp({ args }: AppProps) {
  const win = useWindow();
  const asked = typeof args.pane === 'string' && args.pane in PANES ? (args.pane as PaneId) : null;
  // On small screens the list of panes is a page of its own.
  const pane = asked ?? (win.compact ? null : 'appearance');
  const Pane = pane && PANES[pane].view;
  return (
    <div className="flex h-full">
      <HeaderBar>
        {win.compact && pane && <IconButton label="All settings" icon={ArrowLeft} onClick={() => win.setArgs({})} />}
        <h1 className="flex-1 pl-1 font-semibold">{win.compact && pane ? PANES[pane].name : 'Settings'}</h1>
      </HeaderBar>
      {(!win.compact || !pane) && (
        <nav aria-label="Settings" className={cx('grid shrink-0 content-start gap-0.5 overflow-auto border-r border-line bg-raised/60 p-2', win.compact ? 'w-full' : 'w-48')}>
          {(Object.keys(PANES) as PaneId[]).map((id) => {
            const { name, icon: Icon } = PANES[id];
            return <button key={id} type="button" aria-current={id === pane ? 'page' : undefined} onClick={() => win.setArgs({ pane: id })} className={cx('flex h-9 items-center gap-3 rounded-control px-3 text-left', id === pane ? 'bg-accent-soft' : 'text-dim hover:bg-white/6 hover:text-ink')}><Icon size={17} strokeWidth={1.8} className={id === pane ? 'text-accent-text' : ''} />{name}</button>;
          })}
        </nav>
      )}
      {Pane && <div key={pane} className="min-w-0 flex-1 overflow-auto"><div className="mx-auto grid max-w-2xl gap-7 px-6 py-6">{!win.compact && <h2 className="text-xl font-semibold">{PANES[pane].name}</h2>}<Pane /></div></div>}
    </div>
  );
}

const Group = ({ title, children }: { title?: string; children: ReactNode }) => (
  <section className="grid gap-2.5">{title && <h3 className="font-semibold">{title}</h3>}{children}</section>
);
const Rows = ({ children }: { children: ReactNode }) => <div className="divide-y divide-line border-y border-line">{children}</div>;
const Row = ({ label, note, children }: { label: string; note?: string; children: ReactNode }) => (
  <div className="flex min-h-13 flex-wrap items-center gap-x-6 gap-y-2 py-2.5"><div className="min-w-40 flex-1"><p>{label}</p>{note && <p className="text-xs text-dim">{note}</p>}</div>{children}</div>
);
type BooleanKey = { [K in keyof typeof DEFAULT_SETTINGS]: (typeof DEFAULT_SETTINGS)[K] extends boolean ? K : never }[keyof typeof DEFAULT_SETTINGS];
function ToggleRow({ name, label, note }: { name: BooleanKey; label: string; note?: string }) {
  const on = useSettings((s) => s[name]);
  return <Row label={label} note={note}><Toggle label={label} checked={on} onChange={(v) => updateSettings({ [name]: v })} /></Row>;
}

function WallpaperTile({ id, selected, accent }: { id: WallpaperId; selected: boolean; accent: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => { if (canvas.current) paintWallpaper(canvas.current, id, accent); }, [id, accent]);
  return (
    <button type="button" role="radio" aria-checked={selected} onClick={() => updateSettings({ wallpaper: id })} className="group grid gap-1.5 text-left">
      <span className={cx('relative overflow-hidden rounded-md ring-2 transition-shadow', selected ? 'ring-accent' : 'ring-white/10 group-hover:ring-white/30')}>
        <canvas ref={canvas} width={480} height={300} className="block aspect-[8/5] w-full" />
        {selected && <span className="absolute right-2 bottom-2 grid size-5 place-items-center rounded-full bg-accent-fill text-accent-on"><Check size={13} strokeWidth={3} /></span>}
      </span>
      <span className={selected ? '' : 'text-dim'}>{WALLPAPERS[id].name}</span>
    </button>
  );
}

function Appearance() {
  const { wallpaper, accent } = useSettings();
  return (
    <>
      <Group title="Wallpaper">
        <div role="radiogroup" aria-label="Wallpaper" className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-4">
          {(Object.keys(WALLPAPERS) as WallpaperId[]).map((id) => <WallpaperTile key={id} id={id} selected={wallpaper === id} accent={ACCENTS[accent].base} />)}
        </div>
        <p className="text-dim">{wallpaper.startsWith('file:') ? `Using your picture “${basename(wallpaper)}”. ` : ''}To use your own picture, right-click it in Files and choose Set as wallpaper.</p>
      </Group>
      <Group title="Accent color">
        <div role="radiogroup" aria-label="Accent color" className="flex flex-wrap gap-5">
          {(Object.keys(ACCENTS) as AccentId[]).map((id) => (
            <button key={id} type="button" role="radio" aria-checked={accent === id} onClick={() => updateSettings({ accent: id })} className={cx('grid justify-items-center gap-1.5 text-xs', accent === id ? '' : 'text-dim')}>
              <span className={cx('grid size-8 place-items-center rounded-full', accent === id && 'outline-2 outline-offset-3 outline-white/70')} style={{ background: ACCENTS[id].base, color: ACCENTS[id].on }}>{accent === id && <Check size={16} strokeWidth={3} />}</span>{ACCENTS[id].name}
            </button>
          ))}
        </div>
      </Group>
      <Rows><ToggleRow name="nightLight" label="Night light" note="Warmer colors for late hours" /></Rows>
    </>
  );
}

function DesktopPane() {
  return (
    <Rows>
      <ToggleRow name="desktopIcons" label="Show icons on the desktop" />
      <ToggleRow name="clock24h" label="24-hour clock" />
      <ToggleRow name="restoreSession" label="Reopen windows at startup" note="Bring back the windows you had open last time" />
      <ToggleRow name="doNotDisturb" label="Do not disturb" note="Collect notifications quietly. Errors still appear" />
    </Rows>
  );
}

function DockPane() {
  const s = useSettings();
  return (
    <Rows>
      <Row label="Position"><Segmented label="Dock position" value={s.dockPosition} onChange={(dockPosition) => updateSettings({ dockPosition })} options={[{ value: 'left', label: 'Left' }, { value: 'bottom', label: 'Bottom' }]} /></Row>
      <Row label="Icon size"><Slider label="Icon size" min={28} max={56} step={2} value={s.dockIconSize} onChange={(dockIconSize) => updateSettings({ dockIconSize })} format={(n) => `${n} px`} /></Row>
      <ToggleRow name="dockAutohide" label="Hide automatically" note="Move the pointer to the screen edge to bring it back" />
      <Row label="Pinned apps" note="Drag dock icons to reorder them, or right-click one to unpin it"><Button onClick={() => updateSettings({ pinned: DEFAULT_SETTINGS.pinned })}>Reset</Button></Row>
    </Rows>
  );
}

function AccessibilityPane() {
  const textScale = useSettings((s) => s.textScale);
  return (
    <Rows>
      <Row label="Text size"><Slider label="Text size" min={0.85} max={1.4} step={0.05} value={textScale} onChange={(v) => updateSettings({ textScale: v })} format={(n) => `${Math.round(n * 100)}%`} /></Row>
      <ToggleRow name="reduceMotion" label="Reduce motion" note="Turn off window and overview animations. Your computer’s own setting is always respected" />
    </Rows>
  );
}

const FILE_KEYS = [['Quick Look', 'Space'], ['Undo the last change to files', 'Ctrl+Z'], ['Redo', 'Ctrl+Shift+Z'], ['Rename', 'F2'], ['Move to trash', 'Delete'], ['Search this folder', 'Ctrl+F'], ['Show details', 'Ctrl+I']] as const;
function KeyboardPane() {
  return (
    <>
      {(['Desktop', 'Windows', 'Workspaces'] as const).map((group) => (
        <Group key={group} title={group}><Rows>{SHORTCUTS.filter((s) => s.group === group).map((s) => (
          <Row key={s.label} label={s.label}>{[s.keys, s.fullscreenKeys].filter(Boolean).map((k, i) => <span key={k} className="flex items-center gap-2">{i > 0 && <span className="text-xs text-faint">or</span>}<Keys combo={k!} /></span>)}</Row>
        ))}</Rows></Group>
      ))}
      <Group title="Files and the desktop"><Rows>{FILE_KEYS.map(([label, keys]) => <Row key={label} label={label}><Keys combo={keys} /></Row>)}</Rows></Group>
      <p className="text-dim">Super and Alt+Tab work in full screen, in browsers that allow it (Chrome and Edge). Everywhere else your computer keeps them.</p>
    </>
  );
}
const Keys = ({ combo }: { combo: string }) => <span className="flex gap-1">{combo.split('+').map((k) => <kbd key={k} className="min-w-6 rounded border border-line-strong bg-raised px-1.5 py-0.5 text-center text-xs">{k}</kbd>)}</span>;

/** No backup made here is larger. Reading one that is would fail without saying why. */
const MAX_BACKUP_FILE = 520_000_000;

function StoragePane() {
  const win = useWindow();
  const [usage, setUsage] = useState<{ used: number; capacity: number } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [note, setNote] = useState('');
  const [history, setHistory] = useState(0);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const load = () => {
      void vfs().usage().then(setUsage, () => undefined);
      void vfs().historySize().then(setHistory, () => undefined);
    };
    load();
    void navigator.storage?.persisted?.().then(setPersisted, () => undefined);
    return vfs().watch(load);
  }, []);
  const protect = async () => {
    const granted = await navigator.storage?.persist?.().catch(() => false) ?? false;
    setPersisted(granted);
    setNote(granted ? '' : 'Your browser declined. It usually agrees once you use NexoOS often, bookmark it or install it.');
  };
  const backup = async () => {
    try { downloadBytes(`nexo-os-backup-${new Date().toLocaleDateString('en-CA')}.json`, await (await loadPart('backup')).exportHome(vfs()), 'application/json'); } catch (e) { notify({ title: 'Backup failed', body: errorText(e), tone: 'error', appId: 'settings' }); }
  };
  const restore = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > MAX_BACKUP_FILE) throw new Error('This file is too large to be a NexoOS backup.');
      const { added, renamed } = await (await loadPart('backup')).importHome(vfs(), await file.text());
      notify({ title: 'Backup restored', body: `${added} files added${renamed ? `, ${renamed} under a new name because a different version was already here` : ''}.`, appId: 'settings' });
    } catch (e) { notify({ title: 'Could not restore', body: errorText(e), tone: 'error', appId: 'settings' }); }
  };
  const forget = () => win.ask({
    title: 'Clear all earlier versions?', body: 'Your files stay as they are now. What they held before will be gone for good.', confirm: 'Clear', tone: 'danger',
    submit: async () => { await vfs().clearHistory(); setHistory(0); },
  });
  const erase = () => win.ask({
    title: 'Erase NexoOS?', body: 'Every file, note and setting on this device will be permanently deleted, and NexoOS will restart as new in every open tab. Unsaved work is lost too. Export a backup first if you might want anything back.', confirm: 'Erase everything', tone: 'danger',
    submit: eraseEverything,
  });
  return (
    <>
      {usage && <Group><p className="flex"><span>Virtual disk</span><span className="ml-auto text-dim">{formatBytes(usage.used)} of {formatBytes(usage.capacity)}</span></p><div className="h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full min-w-1 bg-accent" style={{ width: `${(usage.used / usage.capacity) * 100}%` }} /></div></Group>}
      <Rows>
        <Row label="Protect files from cleanup" note={note || (persisted ? 'Your browser has agreed not to clear NexoOS when space runs low' : 'Browsers may clear a site’s data when the disk is nearly full')}>{persisted ? <span className="flex items-center gap-1.5 text-ok"><Check size={15} />Protected</span> : <Button onClick={() => void protect()} disabled={!navigator.storage?.persist}>Protect</Button>}</Row>
        <ToggleRow name="fileHistory" label="Keep earlier versions of files" note={`Up to ${MAX_VERSIONS} for each file. Right-click a file to see them`} />
        <Row label="Earlier versions" note={history ? `They take up ${formatBytes(history)}` : 'None are kept at the moment'}><Button disabled={!history} onClick={() => void forget()}>Clear…</Button></Row>
        <Row label="Back up" note="Save everything in your home folder as one file. Earlier versions, settings and routines are not in it"><Button onClick={() => void backup()}>Export backup</Button></Row>
        <Row label="Restore" note="Adds files from a backup. Nothing already here is overwritten"><Button onClick={() => picker.current?.click()}>Choose file</Button></Row>
        <Row label="Erase everything" note="Delete all files and settings on this device"><Button tone="danger" onClick={() => void erase()}>Erase…</Button></Row>
      </Rows>
      <input ref={picker} type="file" accept="application/json,.json" hidden onChange={(e) => { void restore(e.target.files?.[0]); e.target.value = ''; }} />
    </>
  );
}

function About() {
  const facts = [['Version', __NEXO_VERSION__], ['File storage', vfs().driver.persistent ? 'IndexedDB, on this device' : 'Memory only, not saved'], ['Loaded from', assetOrigin()], ['Works offline', navigator.serviceWorker?.controller ? 'Yes' : savingData() ? 'Off while your browser is saving data' : 'Not yet'], ['Screen', `${innerWidth} × ${innerHeight} at ${devicePixelRatio}×`]];
  return (
    <>
      <div className="flex items-center gap-5"><span className="grid size-20 place-items-center rounded-2xl bg-raised ring-1 ring-line"><NexoMark size={44} /></span><div><p className="text-xl font-semibold">NexoOS</p><p className="text-dim">A browser-native desktop by Nexo Labs</p></div></div>
      <dl className="divide-y divide-line border-y border-line">{facts.map(([k, v]) => <div key={k} className="flex py-2.5"><dt className="text-dim">{k}</dt><dd className="selectable ml-auto text-right">{v}</dd></div>)}</dl>
      <Button className="justify-self-start" onClick={() => void performAloud('system.guide', {}, 'desktop')}>Open the getting started guide</Button>
      <p className="text-dim">NexoOS is a desktop environment, not an operating system kernel or a virtual machine. It runs inside your browser, sends none of your files anywhere, and has no access to the rest of your computer beyond files you choose to import.</p>
    </>
  );
}
