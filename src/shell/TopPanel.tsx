import { BatteryCharging, BatteryFull, BatteryLow, BatteryMedium, BellOff, ChevronLeft, ChevronRight, Clock, Expand, Eye, HardDrive, Moon, PanelLeft, Power, RotateCw, Settings, Shrink, Sparkles, SunMoon, Wifi, WifiOff, X, Zap } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { getApp } from '@/apps/registry';
import { formatBytes, formatCountdown, formatModified, formatTime } from '@/lib/format';
import { vfs } from '@/system/filesystem';
import { launch } from '@/system/launch';
import { clearNotifications, dismiss, markRead, useNotifications, type Notification } from '@/system/notifications';
import { cancelTimer, useTimers } from '@/system/timers';
import { ACCENTS, type AccentId } from '@/theme/accents';
import { updateSettings, useSettings } from '@/system/settings';
import { useBattery, useClock, useFullscreen, useOnline } from '@/system/status';
import { NexoMark } from '@/ui/app-icons';
import { Button, IconButton } from '@/ui/controls';
import { cx } from '@/ui/cx';
import { menuButton } from '@/ui/menu';
import { useWm } from '@/wm/store';
import { performAloud } from './actions';
import { runAction } from './Overlays';
import { restartSafely, toggleFullscreen } from './power';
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
      <div className="relative"><ClockButton open={menu === 'clock'} onClick={() => toggle('clock')} /><TimerPill onClick={() => toggle('clock')} /></div>
      <Indicators open={menu === 'system'} onClick={() => toggle('system')} />
    </header>
      {menu === 'clock' && <Popover label="Calendar and notifications" className="left-1/2 -translate-x-1/2"><CalendarAndNotifications /></Popover>}
      {menu === 'system' && <Popover label="Quick settings" className="right-1.5"><QuickSettings /></Popover>}
    </>
  );
}

function ActiveApp() {
  const id = useWm((s) => s.focusedId);
  const app = useWm((s) => getApp(s.windows[s.focusedId ?? '']?.appId ?? ''));
  if (!id || !app) return null;
  return (
    <button type="button" className={cx(panelButton, 'min-w-0')} aria-label={`${app.name} menu`}
      {...menuButton(() => [
        { label: `New ${app.name} window`, disabled: app.singleton, run: () => launch(app.id) },
        'separator',
        ...windowMenu(id),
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

/** Notifications by the app they came from, the app with the newest first. */
export function groupNotifications(items: Notification[]): { appId: string; items: Notification[] }[] {
  const groups = new Map<string, Notification[]>();
  for (const n of items) groups.set(n.appId ?? '', [...(groups.get(n.appId ?? '') ?? []), n]);
  return [...groups].map(([appId, list]) => ({ appId, items: list }));
}

function CalendarAndNotifications() {
  const items = useNotifications((s) => s.items);
  const dnd = useSettings((s) => s.doNotDisturb);
  useEffect(() => markRead, []);
  return (
    <div className="flex w-[44rem] max-w-full max-sm:w-[21rem] max-sm:flex-col">
      <section className="flex min-h-80 flex-1 flex-col border-line p-3 max-sm:min-h-0 sm:border-r" aria-label="Notifications">
        <div className="mb-2 flex items-center justify-between pl-1">
          <h2 className="font-semibold">Notifications</h2>
          <Button tone="ghost" disabled={!items.length} onClick={clearNotifications}>Clear all</Button>
        </div>
        {items.length === 0
          ? <div className="grid flex-1 place-content-center justify-items-center gap-2 py-6 text-dim"><BellOff size={26} strokeWidth={1.3} className={dnd ? '' : 'hidden'} /><p>{dnd ? 'Do not disturb is on' : 'You’re all caught up'}</p></div>
          : (
            <div className="grid max-h-[26rem] content-start gap-2 overflow-auto">
              {groupNotifications(items).map((g) => <NotificationGroup key={g.appId} {...g} />)}
            </div>
          )}
        <label className="mt-auto flex items-center gap-2 pt-3 pl-1 text-dim">
          <input type="checkbox" className="accent-[var(--accent)]" checked={dnd} onChange={(e) => updateSettings({ doNotDisturb: e.target.checked })} />Do not disturb
        </label>
      </section>
      <div className="flex flex-col"><Calendar /><Timers /></div>
    </div>
  );
}

function NotificationGroup({ appId, items }: { appId: string; items: Notification[] }) {
  const [open, setOpen] = useState(false);
  const h24 = useSettings((s) => s.clock24h);
  const app = getApp(appId);
  const Icon = app?.icon;
  const name = app?.name ?? 'NexoOS';
  return (
    <section aria-label={name} className="rounded-lg bg-white/5 p-1">
      <header className="flex h-7 items-center gap-2 pr-1 pl-2 text-xs text-dim">
        {Icon ? <Icon size={16} /> : <NexoMark size={13} />}<h3 className="flex-1 truncate font-medium">{name}</h3>
        {items.length > 1 && <button type="button" aria-expanded={open} className="rounded px-1.5 hover:bg-white/10 hover:text-ink" onClick={() => setOpen(!open)}>{open ? 'Show less' : `${items.length - 1} more`}</button>}
        <IconButton label={`Clear ${name} notifications`} icon={X} size={13} className="!size-6" onClick={() => dismiss(items.map((n) => n.id))} />
      </header>
      <ul>
        {(open ? items : items.slice(0, 1)).map((n) => (
          <li key={n.id} className="group flex items-start gap-2 rounded-control px-2 py-1.5 hover:bg-white/5">
            <div className="min-w-0 flex-1">
              <p className={cx('font-medium break-words', n.tone === 'error' && 'text-danger')}>{n.title}</p>
              {n.body && <p className="text-xs break-words text-dim">{n.body}</p>}
              {n.action && <button type="button" className="mt-1 text-xs font-medium text-accent-text hover:underline" onClick={() => { runAction(n); dismiss([n.id]); shell.set({ panelMenu: null }); }}>{n.action.label}</button>}
            </div>
            <time className="pt-0.5 text-2xs text-dim">{formatModified(n.at, h24)}</time>
            {items.length > 1 && <IconButton label="Dismiss" icon={X} size={13} className="!size-6" onClick={() => dismiss([n.id])} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What is still running, under the calendar. */
function Timers() {
  const timers = useTimers((s) => s.timers);
  if (!timers.length) return null;
  return (
    <section aria-label="Timers" className="border-t border-line p-3">
      <ul className="grid gap-0.5">
        {timers.slice(0, 4).map((t) => (
          <li key={t.id} className="flex items-center gap-2 pl-1"><Clock size={14} className="text-dim" /><span className="min-w-0 flex-1 truncate">{t.label}</span><Remaining until={t.at} />
            <IconButton label={`Cancel ${t.label}`} icon={X} size={13} className="!size-6" onClick={() => cancelTimer(t.id)} /></li>
        ))}
      </ul>
    </section>
  );
}
/** Ticks on its own, so that nothing around it has to. */
function Remaining({ until }: { until: number }) {
  const now = useClock('second').getTime();
  return <span className="tabular-nums">{formatCountdown(until - now)}</span>;
}

/** The soonest timer, next to the clock for as long as it runs. */
function TimerPill({ onClick }: { onClick: () => void }) {
  const next = useTimers((s) => s.timers[0]);
  if (!next) return null;
  const Icon = next.focus ? Moon : Clock;
  return <button type="button" data-panel-toggle title={next.label} aria-label={`${next.label}, running`} onClick={onClick} className={cx(panelButton, 'absolute top-0 left-full ml-1.5 bg-accent-soft max-sm:hidden')}><Icon size={12} /><Remaining until={next.at} /></button>;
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
  const focusing = useTimers((t) => t.timers.some((x) => x.focus));
  const state = (on: boolean) => (on ? 'On' : 'Off');

  return (
    <div className="w-[21rem] max-w-full p-3">
      <div className="mb-3 flex items-center gap-1 pl-1">
        <span className="mr-auto flex items-center gap-2 text-dim">
          {battery ? <><BatteryGlyph {...battery} size={17} />{Math.round(battery.level * 100)}%{battery.charging && ', charging'}</> : `NexoOS ${__NEXO_VERSION__}`}
        </span>
        <IconButton label="Settings" icon={Settings} onClick={() => { close(); launch('settings'); }} />
        <IconButton label="Suspend" icon={Moon} onClick={() => shell.set({ panelMenu: null, suspended: true })} />
        <IconButton label="Restart NexoOS" icon={RotateCw} onClick={() => { close(); void restartSafely(); }} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Tile icon={fullscreen ? Shrink : Expand} label="Full screen" detail={state(fullscreen)} on={fullscreen} onClick={() => void toggleFullscreen()} />
        <Tile icon={BellOff} label="Do not disturb" detail={state(s.doNotDisturb)} on={s.doNotDisturb} onClick={() => updateSettings({ doNotDisturb: !s.doNotDisturb })} />
        <Tile icon={SunMoon} label="Night light" detail={state(s.nightLight)} on={s.nightLight} onClick={() => updateSettings({ nightLight: !s.nightLight })} />
        <Tile icon={PanelLeft} label="Auto-hide dock" detail={state(s.dockAutohide)} on={s.dockAutohide} onClick={() => updateSettings({ dockAutohide: !s.dockAutohide })} />
        <Tile icon={Zap} label="Reduce motion" detail={state(s.reduceMotion)} on={s.reduceMotion} onClick={() => updateSettings({ reduceMotion: !s.reduceMotion })} />
        <Tile icon={Eye} label="Desktop icons" detail={state(s.desktopIcons)} on={s.desktopIcons} onClick={() => updateSettings({ desktopIcons: !s.desktopIcons })} />
        <Tile icon={Clock} label="Focus" detail={focusing ? 'Ends with its timer' : '25 minutes'} on={focusing} onClick={() => void performAloud(focusing ? 'focus.stop' : 'focus.start', {}, 'desktop')} />
        <Tile icon={Sparkles} label="Nexo AI" detail="Ask for something" on={false} onClick={() => { close(); launch('nexo-ai'); }} />
      </div>
      <div role="radiogroup" aria-label="Accent color" className="mt-3 flex items-center justify-between rounded-lg bg-white/7 px-3 py-2.5">
        <span className="text-dim">Accent</span>
        <span className="flex gap-2.5">
          {(Object.keys(ACCENTS) as AccentId[]).map((id) => (
            <button key={id} type="button" role="radio" aria-checked={s.accent === id} aria-label={ACCENTS[id].name} title={ACCENTS[id].name} onClick={() => updateSettings({ accent: id })}
              className={cx('size-5 rounded-full transition-transform hover:scale-115', s.accent === id && 'outline-2 outline-offset-2 outline-white/70')} style={{ background: ACCENTS[id].base }} />
          ))}
        </span>
      </div>
      <dl className="mt-3 grid gap-1.5 border-t border-line px-1 pt-3 text-dim">
        <div className="flex items-center gap-2.5">{online ? <Wifi size={15} /> : <WifiOff size={15} />}<dt>Network</dt><dd className="ml-auto text-ink">{online ? 'Online' : 'Offline, files still work'}</dd></div>
        {usage && <div className="flex items-center gap-2.5"><HardDrive size={15} /><dt>Disk</dt><dd className="ml-auto text-ink">{formatBytes(usage.used)} of {formatBytes(usage.capacity)}</dd></div>}
      </dl>
    </div>
  );
}
