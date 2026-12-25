import { CircleAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getApp } from '@/apps/registry';
import { formatTime } from '@/lib/format';
import { hideToast, useFlash, useNotifications, type Notification } from '@/system/notifications';
import { useSettings } from '@/system/settings';
import { useClock } from '@/system/status';
import { NexoMark } from '@/ui/app-icons';
import { IconButton } from '@/ui/controls';
import { cx } from '@/ui/cx';
import { useWm } from '@/wm/store';
import { performRef } from './actions';
import { shell, useShell } from './state';

export function SnapPreview() {
  const r = useShell((s) => s.snapPreview);
  if (!r) return null;
  return <div aria-hidden className="pointer-events-none fixed z-[9] animate-fade rounded-lg border-2 border-accent bg-accent-soft transition-all duration-150" style={{ left: r.x + 5, top: r.y + 5, width: r.width - 10, height: r.height - 10 }} />;
}

export function Switcher() {
  const state = useShell((s) => s.switcher);
  const windows = useWm((s) => s.windows);
  if (!state) return null;
  const current = windows[state.ids[state.index]!];
  return (
    <div role="dialog" aria-label="Switch windows" className="pointer-events-none fixed inset-0 z-[70] grid place-items-center">
      <div className="popover max-w-[92vw] p-3">
        <ul className="flex flex-wrap justify-center gap-1">
          {state.ids.map((id, i) => {
            const app = windows[id] && getApp(windows[id].appId);
            return app && <li key={id} aria-current={i === state.index} className={cx('rounded-xl p-3', i === state.index && 'bg-white/14 ring-2 ring-accent')}><app.icon size={58} /></li>;
          })}
        </ul>
        <p aria-live="polite" className="mt-2 truncate text-center text-base font-medium">{current?.title}</p>
      </div>
    </div>
  );
}

export function Toasts() {
  const { items, toasts } = useNotifications();
  const dnd = useSettings((s) => s.doNotDisturb);
  const covered = useShell((s) => s.overview !== 'closed' || s.panelMenu !== null);
  if (covered) return null; // search or the notification list is using that space
  const shown = items.filter((n) => toasts.includes(n.id) && (!dnd || n.tone === 'error'));
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-[calc(var(--panel-h)+10px)] z-[60] grid grid-cols-[minmax(0,24rem)] justify-center gap-2 px-3">
      {shown.map((n) => <Toast key={n.id} item={n} />)}
    </div>
  );
}

const firstShown = new Map<number, number>();

function Toast({ item }: { item: Notification }) {
  useEffect(() => {
    // Search and the panels take this away for a while. Coming back must not start its time again.
    const since = firstShown.get(item.id) ?? Date.now();
    firstShown.set(item.id, since);
    const timer = setTimeout(() => { firstShown.delete(item.id); hideToast(item.id); }, since + (item.tone === 'error' ? 8000 : 5000) - Date.now());
    return () => clearTimeout(timer);
  }, [item]);
  const Icon = getApp(item.appId ?? '')?.icon;
  return (
    <div className="popover pointer-events-auto flex animate-toast items-start gap-3 p-3">
      <span className="mt-0.5 grid w-7 place-items-center">{item.tone === 'error' ? <CircleAlert size={20} className="text-danger" /> : Icon ? <Icon size={26} /> : <NexoMark size={20} />}</span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold break-words">{item.title}</p>
        {item.body && <p className="break-words text-dim">{item.body}</p>}
        {item.action && <button type="button" className="mt-1 font-medium text-accent-text hover:underline" onClick={() => { runAction(item); hideToast(item.id); }}>{item.action.label}</button>}
      </div>
      <IconButton label="Dismiss" icon={X} size={14} className="!size-6" onClick={() => hideToast(item.id)} />
    </div>
  );
}

/** What a notification's button does. */
export function runAction({ action }: Notification): void {
  if (action?.run) action.run();
  else if (action?.do) void performRef(action.do);
}

/** One line at the bottom that confirms what just happened, and offers to take it back. */
export function Snackbar() {
  const current = useFlash((s) => s.flash);
  const [held, hold] = useState(false);
  useEffect(() => {
    if (!current || held) return;
    const timer = setTimeout(() => useFlash.setState({ flash: null }), current.action ? 6000 : 3000);
    return () => clearTimeout(timer);
  }, [current, held]);
  return (
    <div role="status" aria-label="Last action" className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--dock-b,0px)+18px)] z-[60] flex justify-center px-3">
      {current && (
        <div key={current.id} className="popover pointer-events-auto flex max-w-[min(32rem,100%)] animate-rise items-center gap-3 !rounded-full py-2 pr-2.5 pl-4.5"
          onPointerEnter={() => hold(true)} onPointerLeave={() => hold(false)}>
          <span className="truncate py-0.5 pr-1.5">{current.text}</span>
          {current.action && <button type="button" className="rounded-full bg-white/10 px-3 py-0.5 font-medium text-accent-text hover:bg-white/16" onClick={() => { const { run } = current.action!; hold(false); useFlash.setState({ flash: null }); run(); }}>{current.action.label}</button>}
        </div>
      )}
    </div>
  );
}

/** A resting screen. Not called a lock on purpose: it does not protect anything. */
export function SuspendScreen() {
  const on = useShell((s) => s.suspended);
  return on ? <Suspended /> : null;
}
function Suspended() {
  const now = useClock();
  const h24 = useSettings((s) => s.clock24h);
  useEffect(() => {
    const wake = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      shell.set({ suspended: false });
    };
    // Ignore the very click that suspended.
    const timer = setTimeout(() => {
      addEventListener('pointerdown', wake, true);
      addEventListener('keydown', wake, true);
    }, 250);
    return () => {
      clearTimeout(timer);
      removeEventListener('pointerdown', wake, true);
      removeEventListener('keydown', wake, true);
    };
  }, []);
  return (
    <div role="dialog" aria-label="Suspended" className="fixed inset-0 z-[100] grid animate-fade cursor-none place-content-center bg-black/88 text-center backdrop-blur-2xl">
      <p className="text-[clamp(4rem,14vw,9rem)] leading-none font-medium tracking-tight tabular-nums">{formatTime(now, h24).replace(/\s?[AP]M/i, '')}</p>
      <p className="mt-4 text-xl text-dim">{new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(now)}</p>
      <p className="mt-16 text-faint">Click or press any key to resume</p>
    </div>
  );
}
