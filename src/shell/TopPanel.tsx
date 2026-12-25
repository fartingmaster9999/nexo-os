import { BatteryCharging, BatteryFull, BatteryLow, BatteryMedium, BellOff, Clock, Moon, Power, SunMoon, Wifi, WifiOff } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { getApp } from '@/apps/registry';
import { formatCountdown, formatTime } from '@/lib/format';
import { launch } from '@/system/launch';
import { useNotifications } from '@/system/notifications';
import { useTimers } from '@/system/timers';
import { useSettings } from '@/system/settings';
import { useBattery, useClock, useOnline } from '@/system/status';
import { NexoMark } from '@/ui/app-icons';
import { cx } from '@/ui/cx';
import { menuButton } from '@/ui/menu';
import { useWm } from '@/wm/store';
import { shell, useShell } from './state';
import { windowMenu } from './WindowFrame';
import { Part } from '@/ui/Part';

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
      {menu === 'clock' && <Popover label="Calendar and notifications" className="left-1/2 -translate-x-1/2"><Part name="popups">{(p) => <p.CalendarAndNotifications />}</Part></Popover>}
      {menu === 'system' && <Popover label="Quick settings" className="right-1.5"><Part name="popups">{(p) => <p.QuickSettings />}</Part></Popover>}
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

export function BatteryGlyph({ level, charging, size = 15 }: { level: number; charging: boolean; size?: number }) {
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

/** Ticks on its own, so that nothing around it has to. */
export function Remaining({ until }: { until: number }) {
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
