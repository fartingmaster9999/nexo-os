import { create } from 'zustand';
import { formatSpan } from '@/lib/format';
import { notify } from './notifications';
import { storage, updateSettings, useSettings } from './settings';
import { inOneTab, sharedValue } from './tabs';

/** Timers, reminders and focus sessions. They are saved, so closing the page does not lose them. */
export interface Timer {
  id: string;
  label: string;
  /** When it goes off, in milliseconds since 1970. */
  at: number;
  /** How long it was set for. */
  length: number;
  /** A focus session keeps notifications quiet, and puts this setting back when it ends. */
  focus?: { quietBefore: boolean };
}

const KEY = 'nexo.timers';
export const MAX_TIMER = 24 * 3600_000;
const MAX_TIMERS = 50;
/** A computer that slept resumes a timeout with the time it had left, which would be late. */
const RECHECK = 30_000;

export function parseTimers(raw: string | null): Timer[] {
  try {
    const list = JSON.parse(raw ?? '[]') as Partial<Timer>[];
    return list.filter((t): t is Timer => typeof t?.id === 'string' && typeof t.label === 'string' && Number.isFinite(t.at) && Number.isFinite(t.length))
      .map((t) => ({ id: t.id, label: t.label, at: t.at, length: t.length, ...(typeof t.focus?.quietBefore === 'boolean' && { focus: { quietBefore: t.focus.quietBefore } }) }))
      .sort((a, b) => a.at - b.at).slice(0, MAX_TIMERS);
  } catch {
    return [];
  }
}

/** Soonest first. */
export const useTimers = create<{ timers: Timer[] }>(() => ({ timers: parseTimers(storage.get(KEY)) }));
const update = sharedValue(KEY, {
  parse: parseTimers, read: () => useTimers.getState().timers,
  adopt: (timers) => useTimers.setState({ timers: [...timers].sort((a, b) => a.at - b.at) }),
});

export function startTimer(length: number, label: string, focus = false): Timer {
  if (!(length >= 1000 && length <= MAX_TIMER)) throw new Error('Choose a time between one second and 24 hours');
  const timer: Timer = { id: crypto.randomUUID(), label, at: Date.now() + length, length };
  if (focus) timer.focus = focusTimer()?.focus ?? { quietBefore: useSettings.getState().doNotDisturb };
  resumeTimer(timer);
  return timer;
}
export const focusTimer = (): Timer | undefined => useTimers.getState().timers.find((t) => t.focus);

/** Set a timer going, or going again after it was cancelled. There is one focus session at a time. */
export function resumeTimer(timer: Timer): void {
  if (timer.at <= Date.now()) throw new Error('Its time is already over');
  update((timers) => {
    const others = timers.filter((t) => t.id !== timer.id && !(timer.focus && t.focus));
    if (others.length >= MAX_TIMERS) throw new Error(`There can be ${MAX_TIMERS} timers at once`);
    return [...others, timer];
  });
  if (timer.focus) updateSettings({ doNotDisturb: true });
}

/** Resolves to the timer, or undefined if it had already gone off. */
export function cancelTimer(id: string): Timer | undefined {
  let gone: Timer | undefined;
  update((timers) => {
    gone = timers.find((t) => t.id === id);
    return timers.filter((t) => t.id !== id);
  });
  if (gone?.focus) updateSettings({ doNotDisturb: gone.focus.quietBefore });
  return gone;
}

/** Two soft notes. Browsers allow sound only after the page has been used, so silence is not an error. */
function chime(): void {
  try {
    const audio = new AudioContext();
    if (audio.state !== 'running') return void audio.close();
    [659, 880].forEach((pitch, i) => {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      const at = audio.currentTime + i * 0.18;
      tone.frequency.value = pitch;
      volume.gain.setValueAtTime(0, at);
      volume.gain.linearRampToValueAtTime(0.12, at + 0.02);
      volume.gain.exponentialRampToValueAtTime(0.001, at + 0.9);
      tone.connect(volume).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 1);
      if (i) tone.onended = () => void audio.close();
    });
  } catch { /* no sound here */ }
}

function ring(id: string): void {
  const t = cancelTimer(id);
  if (!t) return;
  const ago = Date.now() - t.at;
  const late = ago > 60_000 ? `It ended ${formatSpan(ago)} ago, while NexoOS was closed or asleep.` : undefined;
  notify({ title: t.focus ? 'Focus session finished' : t.label, body: late ?? (t.focus ? 'Time for a break.' : `Set for ${formatSpan(t.length)}.`), appId: 'clock' });
  chime();
}

/**
 * Wait for the soonest timer, whatever happens to the list. Each one goes off in one tab, and the
 * rest learn of it through storage. Returns a cleanup function.
 */
export function startTimers(): () => void {
  let wait: ReturnType<typeof setTimeout> | undefined;
  /** Going off at this moment, here or in another tab. */
  const settling = new Set<string>();
  const check = () => {
    clearTimeout(wait);
    const now = Date.now();
    for (const { id, at } of useTimers.getState().timers) {
      if (at > now || settling.has(id)) continue;
      settling.add(id);
      inOneTab(`nexo.timer.${id}`, () => ring(id), () => useTimers.setState((s) => ({ timers: s.timers.filter((t) => t.id !== id) })));
    }
    const next = useTimers.getState().timers.find((t) => !settling.has(t.id));
    clearTimeout(wait); // ringing changes the list, which comes back here
    if (next) wait = setTimeout(check, Math.min(Math.max(0, next.at - now), RECHECK));
  };
  const unsubscribe = useTimers.subscribe(check);
  const wake = () => { if (!document.hidden) check(); };
  document.addEventListener('visibilitychange', wake);
  check();
  return () => {
    clearTimeout(wait);
    unsubscribe();
    document.removeEventListener('visibilitychange', wake);
  };
}
