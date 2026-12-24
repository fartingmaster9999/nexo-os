import { BatteryCharging, BatteryFull, BatteryLow, BatteryMedium, BellOff, ChevronLeft, ChevronRight, Expand, Eye, HardDrive, Moon, PanelLeft, Power, RotateCw, Settings, Shrink, SunMoon, Wifi, WifiOff, X, Zap } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { getApp } from '@/apps/registry';
import { formatBytes, formatTime } from '@/lib/format';
import { vfs } from '@/system/filesystem';
import { launch } from '@/system/launch';
import { clearNotifications, dismiss, markRead, useNotifications } from '@/system/notifications';
import { updateSettings, useSettings } from '@/system/settings';
import { useBattery, useClock, useFullscreen, useOnline } from '@/system/status';
import { NexoMark } from '@/ui/app-icons';
import { Button, IconButton } from '@/ui/controls';
import { cx } from '@/ui/cx';
import { menuButton } from '@/ui/menu';
import { useFocusedWindow, useWm, wmActions } from '@/wm/store';
import { toggleFullscreen } from './shortcuts';
import { shell, useShell } from './state';
import { windowMenu } from './WindowFrame';

const panelButton = 'flex h-6 items-center gap-2 rounded-full px-2.5 transition-colors hover:bg-white/12';

export function TopPanel() {
  const overview = useShell((s) => s.overview !== 'closed');
  const menu = useShell((s) => s.panelMenu);
  const toggle = (which: 'clock' | 'system') => shell.set({ panelMenu: menu === which ? null : which });
  // Popovers sit outside the header: nested backdrop filters would not blur the desktop.
  return (
    <>
    <header className="chrome fixed inset-x-0 top-0 z-50 grid h-[var(--panel-h)] grid-cols-[1fr_auto_1fr] items-center px-1.5 text-[0.8125rem] font-medium" aria-label="Top panel">
      <div className="flex min-w-0 items-center gap-1">
        <button type="button" aria-expanded={overview} onClick={() => shell.toggleOverview()} className={cx(panelButton, overview && 'bg-white/14')}>
          <NexoMark size={14} /><span className="max-sm:sr-only">Activities</span>
        </button>
        <ActiveApp />
      </div>
      <ClockButton open={menu === 'clock'} onClick={() => toggle('clock')} />
      <Indicators open={menu === 'system'} onClick={() => toggle('system')} />
    </header>
      {menu === 'clock' && <Popover label="Calendar and notifications" className="left-1/2 -translate-x-1/2"><CalendarAndNotifications /></Popover>}
      {menu === 'system' && <Popover label="Quick settings" className="right-1.5"><QuickSettings /></Popover>}
    </>
  );
}

function ActiveApp() {
  const window = useFocusedWindow();
  const app = window && getApp(window.appId);
  if (!window || !app) return null;
  return (
    <button type="button" className={cx(panelButton, 'min-w-0')} aria-label={`${app.name} menu`}
      {...menuButton(() => [
        { label: `New ${app.name} window`, disabled: app.singleton, run: () => launch(app.id) },
        'separator',
        ...windowMenu(window.id),
      ])}>
      <app.icon size={16} /><span className="truncate">{app.name}</span>
    </button>
  );
}

function ClockButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  const now = useClock();
  const h24 = useSettings((s) => s.clock24h);
  const unread = useNotifications((s) => s.unread);
  const dnd = useSettings((s) => s.doNotDisturb);
  const date = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).format(now);
  return (
    <button type="button" data-panel-toggle aria-expanded={open} onClick={onClick} className={cx(panelButton, 'tabular-nums', open && 'bg-white/14')}>
      <span className="max-sm:hidden">{date}</span><span>{formatTime(now, h24)}</span>
      {dnd ? <BellOff size={12} aria-label="Do not disturb is on" /> : unread && <span className="size-1.5 rounded-full bg-accent" role="img" aria-label="Unread notifications" />}
    </button>
  );
}

function BatteryGlyph({ level, charging, size = 15 }: { level: number; charging: boolean; size?: number }) {
  const Icon = charging ? BatteryCharging : level > 0.75 ? BatteryFull : level > 0.25 ? BatteryMedium : BatteryLow;
  return <Icon size={size} aria-hidden />;
}

function Indicators({ open, onClick }: { open: boolean; onClick: () => void }) {
  const online = useOnline();
  const battery = useBattery();
  const night = useSettings((s) => s.nightLight);
  const label = [online ? 'Online' : 'Offline', battery && `battery ${Math.round(battery.level * 100)}%`].filter(Boolean).join(', ');
  return (
    <button type="button" data-panel-toggle aria-expanded={open} aria-label={`Quick settings. ${label}`} onClick={onClick}
      className={cx(panelButton, 'justify-self-end', open && 'bg-white/14')}>
      {night && <SunMoon size={14} aria-hidden />}
      {online ? <Wifi size={14} aria-hidden /> : <WifiOff size={14} className="text-warn" aria-hidden />}
      {battery && <BatteryGlyph {...battery} />}
      <Power size={13} aria-hidden />
    </button>
  );
}

function Popover({ label, className, children }: { label: string; className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const close = () => shell.set({ panelMenu: null });
    const away = (e: PointerEvent) => {
      const target = e.target as Element;
      if (!ref.current?.contains(target) && !target.closest('[data-panel-toggle]')) close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      close();
      previous?.focus();
    };
    addEventListener('pointerdown', away, true);
    addEventListener('keydown', escape);
    return () => {
      removeEventListener('pointerdown', away, true);
      removeEventListener('keydown', escape);
    };
  }, []);
  // The outer element positions: the popover's entry animation owns `transform` on the inner one.
  return (
    <div className={cx('fixed z-50 top-[calc(var(--panel-h)+6px)] text-sm max-w-[calc(100vw-12px)]', className)}>
      <div ref={ref} role="dialog" aria-label={label} tabIndex={-1} data-quiet-focus className="popover max-h-[calc(100dvh-var(--panel-h)-20px)] overflow-auto font-normal outline-none">
        {children}
      </div>
    </div>
  );
}

function CalendarAndNotifications() {
  const items = useNotifications((s) => s.items);
  const dnd = useSettings((s) => s.doNotDisturb);
  const h24 = useSettings((s) => s.clock24h);
  useEffect(() => markRead, []);
  return (
    <div className="flex w-[41rem] max-w-full max-sm:w-[21rem] max-sm:flex-col">
      <section className="flex min-h-72 flex-1 flex-col border-line p-3 max-sm:min-h-0 sm:border-r" aria-label="Notifications">
        <div className="mb-2 flex items-center justify-between pl-1">
          <h2 className="font-semibold">Notifications</h2>
          <Button tone="ghost" disabled={!items.length} onClick={clearNotifications}>Clear all</Button>
        </div>
        {items.length === 0
          ? <p className="grid flex-1 place-items-center py-6 text-dim">{dnd ? 'Do not disturb is on' : 'You’re all caught up'}</p>
          : (
            <ul className="grid max-h-80 content-start gap-0.5 overflow-auto">
              {items.map((n) => {
                const Icon = getApp(n.appId ?? '')?.icon;
                return (
                  <li key={n.id} className="group flex items-start gap-3 rounded-control p-2 hover:bg-white/5">
                    <span className="mt-0.5 grid w-6 place-items-center">{Icon ? <Icon size={22} /> : <NexoMark size={17} />}</span>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium break-words">{n.title}</p>
                      {n.body && <p className="text-xs break-words text-dim">{n.body}</p>}
                      {n.action && <button type="button" className="mt-1 text-xs font-medium text-accent-text hover:underline" onClick={() => { n.action!.run(); dismiss(n.id); shell.set({ panelMenu: null }); }}>{n.action.label}</button>}
                    </div>
                    <time className="pt-0.5 text-2xs text-faint">{formatTime(new Date(n.at), h24)}</time>
                    <IconButton label="Dismiss" icon={X} size={13} className="!size-6" onClick={() => dismiss(n.id)} />
                  </li>
                );
              })}
            </ul>
          )}
        <label className="mt-auto flex items-center gap-2 pt-3 pl-1 text-dim">
          <input type="checkbox" className="accent-[var(--accent)]" checked={dnd} onChange={(e) => updateSettings({ doNotDisturb: e.target.checked })} />Do not disturb
        </label>
      </section>
      <Calendar />
    </div>
  );
}

function Calendar() {
  const today = useClock();
  const [offset, setOffset] = useState(0);
  const month = new Date(today.getFullYear(), today.getMonth() + offset, 1);
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
  const firstDay = (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 7;
  const lead = (month.getDay() - (firstDay % 7) + 7) % 7;
  const days = Array.from({ length: 42 }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i - lead + 1));
  return (
    <section className="w-[19rem] max-w-full p-4" aria-label="Calendar">
      <p className="text-dim">{new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(today)}</p>
      <p className="mb-3 text-xl font-semibold">{new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' }).format(today)}</p>
      <div className="mb-1 flex items-center justify-between">
        <IconButton label="Previous month" icon={ChevronLeft} onClick={() => setOffset(offset - 1)} />
        <button type="button" className="rounded-control px-2 py-1 font-medium hover:bg-white/8" title="Back to today" onClick={() => setOffset(0)} aria-live="polite">
          {new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(month)}
        </button>
        <IconButton label="Next month" icon={ChevronRight} onClick={() => setOffset(offset + 1)} />
      </div>
      <div className="grid grid-cols-7 justify-items-center text-center tabular-nums">
        {days.slice(0, 7).map((d) => <span key={d.getDay()} className="py-1 text-2xs text-faint">{new Intl.DateTimeFormat(undefined, { weekday: 'narrow' }).format(d)}</span>)}
        {days.map((d) => {
          const isToday = d.toDateString() === today.toDateString();
          return (
            <span key={d.toISOString()} aria-current={isToday ? 'date' : undefined}
              className={cx('grid size-8 place-items-center rounded-full', isToday ? 'bg-accent-fill font-semibold text-accent-on' : d.getMonth() !== month.getMonth() && 'text-faint')}>
              {d.getDate()}
            </span>
          );
        })}
      </div>
    </section>
  );
}

function Tile({ icon: Icon, label, detail, on, onClick }: { icon: ComponentType<{ size?: number }>; label: string; detail: string; on: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={cx('flex h-[3.1rem] items-center gap-2.5 rounded-lg px-3 text-left transition-colors', on ? 'bg-accent-fill text-accent-on hover:brightness-110' : 'bg-white/7 hover:bg-white/12')}>
      <Icon size={17} /><span className="min-w-0"><span className="block truncate font-medium">{label}</span><span className="block truncate text-2xs opacity-95">{detail}</span></span>
    </button>
  );
}

function QuickSettings() {
  const s = useSettings();
  const fullscreen = useFullscreen();
  const online = useOnline();
  const battery = useBattery();
  const [usage, setUsage] = useState<{ used: number; capacity: number } | null>(null);
  useEffect(() => void vfs().usage().then(setUsage, () => undefined), []);
  const close = () => shell.set({ panelMenu: null });
  const state = (on: boolean) => (on ? 'On' : 'Off');

  const restart = async () => {
    close();
    // Give every window with unsaved work its say before the page goes away.
    if (wmActions.hasGuards()) {
      for (const id of useWm.getState().order) if (wmActions.isGuarded(id) && !(await wmActions.close(id))) return;
    }
    location.reload();
  };

  return (
    <div className="w-[21rem] max-w-full p-3">
      <div className="mb-3 flex items-center gap-1 pl-1">
        <span className="mr-auto flex items-center gap-2 text-dim">
          {battery ? <><BatteryGlyph {...battery} size={17} />{Math.round(battery.level * 100)}%{battery.charging && ', charging'}</> : `NexoOS ${__NEXO_VERSION__}`}
        </span>
        <IconButton label="Settings" icon={Settings} onClick={() => { close(); launch('settings'); }} />
        <IconButton label="Suspend" icon={Moon} onClick={() => shell.set({ panelMenu: null, suspended: true })} />
        <IconButton label="Restart NexoOS" icon={RotateCw} onClick={() => void restart()} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Tile icon={fullscreen ? Shrink : Expand} label="Full screen" detail={state(fullscreen)} on={fullscreen} onClick={() => void toggleFullscreen()} />
        <Tile icon={BellOff} label="Do not disturb" detail={state(s.doNotDisturb)} on={s.doNotDisturb} onClick={() => updateSettings({ doNotDisturb: !s.doNotDisturb })} />
        <Tile icon={SunMoon} label="Night light" detail={state(s.nightLight)} on={s.nightLight} onClick={() => updateSettings({ nightLight: !s.nightLight })} />
        <Tile icon={PanelLeft} label="Auto-hide dock" detail={state(s.dockAutohide)} on={s.dockAutohide} onClick={() => updateSettings({ dockAutohide: !s.dockAutohide })} />
        <Tile icon={Zap} label="Reduce motion" detail={state(s.reduceMotion)} on={s.reduceMotion} onClick={() => updateSettings({ reduceMotion: !s.reduceMotion })} />
        <Tile icon={Eye} label="Desktop icons" detail={state(s.desktopIcons)} on={s.desktopIcons} onClick={() => updateSettings({ desktopIcons: !s.desktopIcons })} />
      </div>
      <dl className="mt-3 grid gap-1.5 border-t border-line px-1 pt-3 text-dim">
        <div className="flex items-center gap-2.5">{online ? <Wifi size={15} /> : <WifiOff size={15} />}<dt>Network</dt><dd className="ml-auto text-ink">{online ? 'Online' : 'Offline, files still work'}</dd></div>
        {usage && <div className="flex items-center gap-2.5"><HardDrive size={15} /><dt>Disk</dt><dd className="ml-auto text-ink">{formatBytes(usage.used)} of {formatBytes(usage.capacity)}</dd></div>}
      </dl>
    </div>
  );
}
