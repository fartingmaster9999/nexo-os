import { Flag, Moon, Pause, Play, Plus, RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AppProps } from '@/apps/types';
import { formatCountdown, formatSpan, formatTime } from '@/lib/format';
import { notify } from '@/system/notifications';
import { storage, useSettings } from '@/system/settings';
import { useClock } from '@/system/status';
import { cancelTimer, startTimer, useTimers, type Timer } from '@/system/timers';
import { HeaderBar, useWindow } from '@/system/window-api';
import { Button, IconButton, Segmented, Toggle } from '@/ui/controls';
import { cx } from '@/ui/cx';
import { formatLap, offsetLabel, parseZones, searchZones, zoneCity } from './time';

type Tab = 'timers' | 'stopwatch' | 'world';

export default function ClockApp({ args }: AppProps) {
  const win = useWindow();
  const tab: Tab = args.tab === 'stopwatch' || args.tab === 'world' ? args.tab : 'timers';
  return (
    <div className="h-full overflow-auto">
      <HeaderBar>
        <h1 className="sr-only">Clock</h1>
        <div className="flex flex-1 justify-center"><Segmented label="View" value={tab} onChange={(to) => win.setArgs({ ...args, tab: to })} options={[{ value: 'timers', label: 'Timers' }, { value: 'stopwatch', label: 'Stopwatch' }, { value: 'world', label: 'World' }]} /></div>
      </HeaderBar>
      {tab === 'timers' ? <Timers /> : tab === 'stopwatch' ? <Stopwatch args={args} /> : <World />}
    </div>
  );
}

// ── Timers ───────────────────────────────────────────────────────────────────

const PRESETS = [1, 5, 10, 15, 25, 45, 60];

function Timers() {
  const timers = useTimers((s) => s.timers);
  const [minutes, setMinutes] = useState('10');
  const [label, setLabel] = useState('');
  const [focus, setFocus] = useState(false);
  const length = Number(minutes) * 60_000;
  const valid = length >= 1000 && length <= 24 * 3600_000;
  const start = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    try {
      startTimer(length, label.trim() || (focus ? 'Focus' : 'Timer'), focus);
      setLabel('');
    } catch (error) { notify({ title: 'Could not start the timer', body: (error as Error).message, tone: 'error', appId: 'clock' }); }
  };
  return (
    <div className="mx-auto grid max-w-lg gap-5 p-5">
      {timers.length > 0 && <ul className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-3" aria-label="Running timers">{timers.map((t) => <Running key={t.id} timer={t} />)}</ul>}
      <form className="grid gap-4 rounded-xl bg-raised p-4 ring-1 ring-line" onSubmit={start}>
        <div role="group" aria-label="Minutes" className="grid grid-cols-[repeat(auto-fit,minmax(3.4rem,1fr))] gap-1.5">
          {PRESETS.map((m) => <button key={m} type="button" aria-pressed={minutes === String(m)} onClick={() => setMinutes(String(m))} className={cx('h-9 min-w-12 flex-1 rounded-control tabular-nums transition-colors', minutes === String(m) ? 'bg-accent-fill text-accent-on' : 'bg-white/7 hover:bg-white/12')}>{m} min</button>)}
        </div>
        <div className="flex gap-3 max-sm:flex-col">
          <label className="grid w-28 gap-1 text-xs text-dim">Minutes<input className="field w-full min-w-0 text-sm text-ink tabular-nums" type="number" min={0.1} max={1440} step="any" value={minutes} onChange={(e) => setMinutes(e.target.value)} /></label>
          <label className="grid min-w-0 flex-1 gap-1 text-xs text-dim">What for<input className="field w-full min-w-0 text-sm text-ink" maxLength={80} placeholder={focus ? 'Focus' : 'Timer'} value={label} onChange={(e) => setLabel(e.target.value)} /></label>
        </div>
        <div className="flex items-center gap-3">
          <Toggle label="Focus session" checked={focus} onChange={setFocus} />
          <span className="min-w-0 flex-1 leading-tight"><span className="block">Focus session</span><span className="block text-xs text-dim">Holds back notifications until it ends</span></span>
          <Button type="submit" tone="accent" icon={Play} disabled={!valid}>Start</Button>
        </div>
      </form>
      <p className="text-center text-xs text-dim">Timers keep going when this window is closed. They need NexoOS to stay open to ring.</p>
    </div>
  );
}

const RADIUS = 46;
const ROUND = 2 * Math.PI * RADIUS;
function Running({ timer }: { timer: Timer }) {
  const now = useClock('second').getTime();
  const h24 = useSettings((s) => s.clock24h);
  const left = Math.max(0, timer.at - now);
  return (
    <li className="group relative grid justify-items-center gap-2 rounded-xl bg-raised p-4 ring-1 ring-line">
      <span className="relative grid size-28 place-items-center">
        <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" aria-hidden>
          <circle cx="50" cy="50" r={RADIUS} fill="none" stroke="#ffffff14" strokeWidth="5" />
          <circle cx="50" cy="50" r={RADIUS} fill="none" stroke="var(--accent)" strokeWidth="5" strokeLinecap="round" strokeDasharray={ROUND} strokeDashoffset={ROUND * (1 - Math.min(1, left / timer.length))} className="transition-[stroke-dashoffset] duration-1000 ease-linear" />
        </svg>
        <span role="timer" aria-label={`${timer.label}, ${formatSpan(left)} left`} className="text-lg font-medium tabular-nums">{formatCountdown(left)}</span>
      </span>
      <span className="flex max-w-full items-center gap-1.5 font-medium">{timer.focus && <Moon size={13} className="shrink-0 text-accent-text" />}<span className="truncate">{timer.label}</span></span>
      <span className="text-xs text-dim">Ends at {formatTime(new Date(timer.at), h24)}</span>
      <IconButton label={`Cancel ${timer.label}`} icon={X} size={14} className="!absolute top-1.5 right-1.5" onClick={() => cancelTimer(timer.id)} />
    </li>
  );
}

// ── Stopwatch ────────────────────────────────────────────────────────────────

function Stopwatch({ args }: AppProps) {
  const win = useWindow();
  // Kept with the window, so it survives a reload and keeps counting through it.
  const from = typeof args.from === 'number' ? args.from : null;
  const before = typeof args.before === 'number' ? args.before : 0;
  const laps = typeof args.laps === 'string' ? args.laps.split(',').map(Number).filter(Number.isFinite) : [];
  const face = useRef<HTMLSpanElement>(null);
  const total = () => before + (from === null ? 0 : Date.now() - from);
  const save = (change: Record<string, string | number | undefined>) => win.setArgs({ ...args, ...change });

  useEffect(() => {
    const draw = () => { if (face.current) face.current.textContent = formatLap(before + (from === null ? 0 : Date.now() - from)); };
    draw();
    if (from === null) return;
    // Written straight to the page: sixty renders a second for one number would be a waste.
    let handle = requestAnimationFrame(function loop() { draw(); handle = requestAnimationFrame(loop); });
    return () => cancelAnimationFrame(handle);
  }, [from, before]);

  return (
    <div className="mx-auto grid max-w-sm justify-items-center gap-6 px-5 py-9">
      <span ref={face} role="timer" aria-label="Stopwatch" className="text-[3.4rem] leading-none font-light tabular-nums" />
      <div className="flex gap-2.5">
        <Button className="!h-10 min-w-28" icon={from === null ? RotateCcw : Flag} disabled={from === null && !before} onClick={() => (from === null ? save({ before: 0, laps: undefined }) : save({ laps: [total(), ...laps].slice(0, 99).join(',') }))}>{from === null ? 'Reset' : 'Lap'}</Button>
        <Button className="!h-10 min-w-28" tone="accent" icon={from === null ? Play : Pause} onClick={() => save(from === null ? { from: Date.now() } : { from: undefined, before: total() })}>{from === null ? (before ? 'Go on' : 'Start') : 'Pause'}</Button>
      </div>
      {laps.length > 0 && (
        <table className="w-full tabular-nums"><thead className="text-left text-xs text-dim"><tr className="[&>th]:py-1 [&>th]:font-normal"><th>Lap</th><th className="text-right">Time</th><th className="text-right">Total</th></tr></thead>
          <tbody>{laps.map((at, i) => <tr key={at} className="border-t border-line [&>td]:py-1.5"><td>{laps.length - i}</td><td className="text-right">{formatLap(at - (laps[i + 1] ?? 0))}</td><td className="text-right text-dim">{formatLap(at)}</td></tr>)}</tbody></table>
      )}
    </div>
  );
}

// ── World clock ──────────────────────────────────────────────────────────────

const KEY = 'nexo.zones';

function World() {
  const now = useClock('second');
  const h24 = useSettings((s) => s.clock24h);
  const [zones, setZones] = useState(() => parseZones(storage.get(KEY)));
  const [query, setQuery] = useState('');
  const save = (list: string[]) => { setZones(list); storage.set(KEY, JSON.stringify(list)); };
  const found = searchZones(query).filter((z) => !zones.includes(z)).slice(0, 6);
  const time = (zone: string) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hourCycle: h24 ? 'h23' : 'h12', timeZone: zone }).format(now);
  return (
    <div className="mx-auto grid max-w-lg gap-5 p-5">
      <div className="flex items-center justify-center gap-7">
        <Face now={now} />
        <div><p className="text-[2.1rem] leading-tight font-light tabular-nums">{formatTime(now, h24, true)}</p><p className="text-dim">{new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(now)}</p></div>
      </div>
      <ul className="divide-y divide-line border-y border-line" aria-label="Cities">
        {zones.map((z) => (
          <li key={z} className="flex items-center gap-3 py-2"><span className="min-w-0 flex-1"><span className="block truncate font-medium">{zoneCity(z)}</span><span className="block text-xs text-dim">{offsetLabel(z, now)}</span></span><span className="text-lg tabular-nums">{time(z)}</span><IconButton label={`Remove ${zoneCity(z)}`} icon={X} size={14} onClick={() => save(zones.filter((x) => x !== z))} /></li>
        ))}
        {!zones.length && <li className="py-4 text-center text-dim">Add a city to compare its time with yours</li>}
      </ul>
      <div className="grid gap-1.5">
        <input className="field" placeholder="Add a city, such as Tokyo" aria-label="Add a city" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && found[0]) { save([...zones, found[0]]); setQuery(''); } }} />
        {query.trim() && (found.length ? found.map((z) => <button key={z} type="button" onClick={() => { save([...zones, z]); setQuery(''); }} className="flex items-center gap-2 rounded-control px-2.5 py-1.5 text-left hover:bg-white/7"><Plus size={14} className="text-dim" /><span className="flex-1">{zoneCity(z)}</span><span className="text-dim tabular-nums">{time(z)}</span></button>) : <p className="px-2.5 text-dim">No city matches. Try the largest city nearby.</p>)}
      </div>
    </div>
  );
}

function Face({ now }: { now: Date }) {
  const [h, m, s] = [now.getHours(), now.getMinutes(), now.getSeconds()];
  const hand = (turn: number, length: number, width: number, color: string) => <path d={`M50 50V${50 - length}`} stroke={color} strokeWidth={width} strokeLinecap="round" transform={`rotate(${turn * 360} 50 50)`} />;
  return (
    <svg viewBox="0 0 100 100" className="size-32" aria-hidden>
      <circle cx="50" cy="50" r="48" fill="#ffffff0a" stroke="#ffffff26" />
      {Array.from({ length: 12 }, (_, i) => <path key={i} d="M50 6v5" stroke={i % 3 ? '#8590a3' : '#e9edf4'} strokeWidth={i % 3 ? 1.4 : 2.4} strokeLinecap="round" transform={`rotate(${i * 30} 50 50)`} />)}
      {hand(((h % 12) + m / 60) / 12, 24, 4, '#e9edf4')}{hand((m + s / 60) / 60, 35, 3, '#e9edf4')}{hand(s / 60, 38, 1.4, 'var(--accent)')}
      <circle cx="50" cy="50" r="3" fill="var(--accent)" />
    </svg>
  );
}
